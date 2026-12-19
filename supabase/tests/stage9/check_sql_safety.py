#!/usr/bin/env python3
"""
Static safety checker for the Stage 9 functional test SQL files.

Standard library only. Usage:
    python3 -I check_sql_safety.py FILE.sql [FILE.sql ...]
Exit status 0 = every file passed; 1 = at least one violation; 2 = usage error.

The checker is QUOTE-AWARE. It lexes each file the way psql/PostgreSQL do:
  --line comments, /* nested block comments */, 'single-quoted strings' (with ''
  doubling), "double-quoted identifiers", and $tag$ dollar-quoted bodies $tag$.
So legitimate PL/pgSQL such as END;  END IF;  END LOOP;  CASE ... END, or the word
COMMIT inside a message string, is never mistaken for transaction control.

It FAILS CLOSED: anything not explicitly allowed is rejected. A file that is not
valid UTF-8 is rejected.

Whole-file rules
  R1  No backslash anywhere. This blocks every psql meta-command
      (\\c, \\connect, \\!, \\i, \\ir, \\o, \\gexec, \\set, \\if ...) and
      backslash escapes in E'' strings.
  R2  No mention of the runner's guard objects or temp schema:
      "rt_trip", "rtguard", "pg_temp" (case-insensitive, even inside strings).
  R3  Must lex cleanly: no unterminated string, identifier, comment or dollar quote.
  R4  No Unicode-escape literals or identifiers (U&'..', U&"..") and no UESCAPE,
      so a guard object cannot be named without its plain spelling (R2).

Top-level statements (split on ';' outside quotes) - ALLOWLIST ONLY
  DO [LANGUAGE plpgsql] $tag$ ... $tag$ [LANGUAGE plpgsql]
  SET LOCAL ROLE authenticated | anon | service_role
  RESET ROLE
  SET LOCAL request.jwt.claims = '<literal>'     (or TO '<literal>')
      literal must be '' or a JSON object whose keys are a subset of
      {"sub","role"}; "sub" a UUID, "role" "authenticated" or "anon".
  Everything else is rejected.

Inside every DO body (lexed again, quote-aware). Names are compared
case-insensitively and the rules apply to "quoted identifiers" as well as to
plain words, so "set_config"(...) or "COMMIT" are caught too.
  D1  Forbidden names: transaction control, session state, DDL and
      non-transactional commands (COMMIT ROLLBACK ABORT SAVEPOINT RELEASE PREPARE
      CALL EXECUTE COPY LISTEN UNLISTEN NOTIFY DISCARD LOAD VACUUM ANALYZE
      CHECKPOINT CLUSTER REINDEX LOCK CREATE ALTER DROP GRANT REVOKE COMMENT
      SECURITY IMPORT REFRESH RESET REASSIGN UESCAPE).
  D2  SET only as the SET clause of UPDATE (directly after a name or UPDATE),
      never as a statement.
  D3  set_config(...) only with a literal first argument starting 'rtest.'.
  D4  Forbidden functions and relations: dblink*, pg_settings,
      pg_file_settings, backend signalling, server file access, large objects,
      notifications, WAL control, query_to_xml-style SQL runners, advisory locks
      (session-level), nextval/setval (not rolled back).
  D5  No dollar-quoted text inside a DO body (blocks nested DO $x$ ... $x$ and
      any other hidden body).
  D6  The word DO is allowed only as ON CONFLICT DO NOTHING / DO UPDATE
      (blocks nested DO '...' blocks).
  D7  PL/pgSQL statement allowlist. Every statement must start with one of:
      PERFORM SELECT INSERT UPDATE DELETE TRUNCATE WITH RAISE RETURN NULL GET
      ASSERT EXIT CONTINUE, an assignment (name := ...), or control flow
      (IF/ELSIF/ELSE, CASE/WHEN, FOR/FOREACH/WHILE/LOOP, BEGIN/EXCEPTION/END,
      DECLARE, <<label>>). Anything else is rejected.
"""

import json
import re
import sys

ALLOWED_ROLES = {"authenticated", "anon", "service_role"}
ALLOWED_CLAIM_ROLES = {"authenticated", "anon"}
FORBIDDEN_SUBSTRINGS = ("rt_trip", "rtguard", "pg_temp")

DO_FORBIDDEN_WORDS = {
    "COMMIT", "ROLLBACK", "ABORT", "SAVEPOINT", "RELEASE", "PREPARE", "CALL",
    "EXECUTE", "COPY", "LISTEN", "UNLISTEN", "NOTIFY", "DISCARD", "LOAD",
    "VACUUM", "ANALYZE", "CHECKPOINT", "CLUSTER", "REINDEX", "LOCK", "CREATE",
    "ALTER", "DROP", "GRANT", "REVOKE", "COMMENT", "SECURITY", "IMPORT",
    "REFRESH", "RESET", "REASSIGN", "UESCAPE",
}
DO_FORBIDDEN_FUNCS = {
    "PG_SETTINGS", "PG_FILE_SETTINGS",
    "PG_TERMINATE_BACKEND", "PG_CANCEL_BACKEND", "PG_RELOAD_CONF",
    "PG_READ_FILE", "PG_READ_BINARY_FILE", "PG_LS_DIR", "PG_STAT_FILE",
    "LO_IMPORT", "LO_EXPORT", "LO_UNLINK", "PG_NOTIFY", "PG_PROMOTE",
    "PG_SWITCH_WAL", "PG_CREATE_RESTORE_POINT", "PG_LOGICAL_EMIT_MESSAGE",
    "QUERY_TO_XML", "QUERY_TO_XMLSCHEMA", "QUERY_TO_XML_AND_XMLSCHEMA",
    "CURSOR_TO_XML", "CURSOR_TO_XMLSCHEMA",
    "TS_STAT", "TS_REWRITE",                      # run a SQL string via SPI
    "NEXTVAL", "SETVAL",
}
DO_FORBIDDEN_PREFIXES = ("DBLINK", "PG_ADVISORY_", "PG_TRY_ADVISORY_")

# Tokens after which a SET would begin a new PL/pgSQL statement.
STATEMENT_BOUNDARY_WORDS = {
    "BEGIN", "THEN", "ELSE", "LOOP", "DECLARE", "EXCEPTION", "DO", "AS", "IS",
}

# D7 statement allowlist.
SIMPLE_STATEMENT_WORDS = {
    "PERFORM", "SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "WITH",
    "RAISE", "RETURN", "NULL", "GET", "ASSERT", "EXIT", "CONTINUE",
}
HEADER_WORDS = {"IF", "ELSIF", "WHILE", "FOR", "FOREACH", "WHEN"}   # header ends at THEN / LOOP
OPENER_WORDS = {"BEGIN", "LOOP", "ELSE", "EXCEPTION"}               # next token starts a statement
RESERVED_NOT_ASSIGNABLE = (SIMPLE_STATEMENT_WORDS | HEADER_WORDS | OPENER_WORDS | DO_FORBIDDEN_WORDS
                           | {"SET", "END", "CASE", "DECLARE", "DO", "THEN", "SHOW", "START",
                              "MERGE", "VALUES", "TABLE", "FETCH", "MOVE", "OPEN", "CLOSE"})

UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
DOLLAR_RE = re.compile(r"\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$")
PARAM_RE = re.compile(r"\$[0-9]+")
WORD_RE = re.compile(r"[A-Za-z_\u0080-￿][A-Za-z0-9_$\u0080-￿]*")
NUM_RE = re.compile(r"(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")


class CheckError(Exception):
    def __init__(self, line, message):
        super().__init__(message)
        self.line = line
        self.message = message


class Tok:
    __slots__ = ("kind", "text", "value", "line", "body_line")

    def __init__(self, kind, text, value, line, body_line=None):
        self.kind = kind          # word | qident | string | dollar | param | num | op
        self.text = text          # raw source text
        self.value = value        # WORD upper-cased; string/qident/dollar contents; op char
        self.line = line
        self.body_line = body_line

    def __repr__(self):
        return "Tok(%s,%r)" % (self.kind, self.value)


def _is_ident_char(ch):
    return ch.isalnum() or ch in "_$" or ord(ch) >= 0x80


def lex(src, base_line=1):
    """Tokenise SQL / PL/pgSQL text. Comments are dropped (they act as whitespace)."""
    toks = []
    i = 0
    n = len(src)

    def line_at(pos):
        return base_line + src.count("\n", 0, pos)

    while i < n:
        c = src[i]
        if c.isspace():
            i += 1
            continue
        if src.startswith("--", i):
            j = src.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if src.startswith("/*", i):
            depth, j = 1, i + 2
            while j < n and depth:
                if src.startswith("/*", j):
                    depth, j = depth + 1, j + 2
                elif src.startswith("*/", j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            if depth:
                raise CheckError(line_at(i), "R3 unterminated block comment")
            i = j
            continue
        if c == "'" or c == '"':
            quote = c
            j, buf = i + 1, []
            while True:
                if j >= n:
                    raise CheckError(line_at(i), "R3 unterminated %s" % (
                        "string literal" if quote == "'" else "quoted identifier"))
                if src[j] == quote:
                    if j + 1 < n and src[j + 1] == quote:
                        buf.append(quote)
                        j += 2
                        continue
                    break
                buf.append(src[j])
                j += 1
            kind = "string" if quote == "'" else "qident"
            toks.append(Tok(kind, src[i:j + 1], "".join(buf), line_at(i)))
            i = j + 1
            continue
        if c == "$":
            prev_is_ident = i > 0 and _is_ident_char(src[i - 1])
            m = None if prev_is_ident else DOLLAR_RE.match(src, i)
            if m:
                delim = m.group(0)
                end = src.find(delim, m.end())
                if end < 0:
                    raise CheckError(line_at(i), "R3 unterminated dollar quote %s" % delim)
                toks.append(Tok("dollar", src[i:end + len(delim)], src[m.end():end],
                                line_at(i), body_line=line_at(m.end())))
                i = end + len(delim)
                continue
            m = PARAM_RE.match(src, i)
            if m:
                toks.append(Tok("param", m.group(0), m.group(0), line_at(i)))
                i = m.end()
                continue
            toks.append(Tok("op", c, c, line_at(i)))
            i += 1
            continue
        if c.isalpha() or c == "_" or ord(c) >= 0x80:
            m = WORD_RE.match(src, i)
            word = m.group(0)
            nxt = src[m.end()] if m.end() < n else ""
            # String prefixes: E'..'  B'..'  X'..'  N'..'  (no escapes possible: R1 bans '\')
            if word.upper() in ("E", "B", "X", "N") and nxt == "'":
                i = m.end()
                continue
            # R4: Unicode-escape strings / identifiers are never allowed.
            if word.upper() == "U" and nxt == "&":
                raise CheckError(line_at(i), "R4 U& Unicode-escape literal or identifier is not allowed")
            toks.append(Tok("word", word, word.upper(), line_at(i)))
            i = m.end()
            continue
        if c.isdigit() or (c == "." and i + 1 < n and src[i + 1].isdigit()):
            m = NUM_RE.match(src, i)
            toks.append(Tok("num", m.group(0), m.group(0), line_at(i)))
            i = m.end()
            continue
        toks.append(Tok("op", c, c, line_at(i)))
        i += 1
    return toks


def split_statements(toks):
    stmts, cur = [], []
    for t in toks:
        if t.kind == "op" and t.value == ";":
            if cur:
                stmts.append(cur)
            cur = []
        else:
            cur.append(t)
    if cur:
        stmts.append(cur)
    return stmts


def _words(stmt):
    return [t.value if t.kind == "word" else None for t in stmt]


def _name(tok):
    """Upper-cased name of a word or quoted identifier; None for other tokens."""
    if tok is None:
        return None
    if tok.kind == "word":
        return tok.value
    if tok.kind == "qident":
        return tok.value.upper()
    return None


def _check_claims_literal(tok):
    raw = tok.value
    if raw == "":
        return None
    try:
        obj = json.loads(raw)
    except ValueError:
        return "claims literal is not valid JSON"
    if not isinstance(obj, dict):
        return "claims literal must be a JSON object"
    extra = set(obj) - {"sub", "role"}
    if extra:
        return "claims literal has unexpected keys: %s" % ", ".join(sorted(extra))
    if "sub" in obj and not (isinstance(obj["sub"], str) and UUID_RE.match(obj["sub"])):
        return "claims 'sub' must be a UUID string"
    if "role" in obj and obj["role"] not in ALLOWED_CLAIM_ROLES:
        return "claims 'role' must be authenticated or anon"
    return None


def _check_token_rules(toks):
    """D1-D6: rules that apply to every token of a DO body."""
    errors = []
    prev = None
    for idx, t in enumerate(toks):
        name = _name(t)
        nxt = toks[idx + 1] if idx + 1 < len(toks) else None
        if t.kind == "dollar":
            errors.append((t.line, "D5 dollar-quoted text is not allowed inside a DO body"))
        elif name is not None:
            if name in DO_FORBIDDEN_WORDS:
                errors.append((t.line, "D1 forbidden keyword %s inside DO body" % name))
            elif name in DO_FORBIDDEN_FUNCS or name.startswith(DO_FORBIDDEN_PREFIXES):
                errors.append((t.line, "D4 forbidden function or relation %s inside DO body" % t.text))
            elif name == "SET" and t.kind == "word":
                ok = prev is not None and (
                    prev.kind == "qident" or
                    (prev.kind == "word" and prev.value not in STATEMENT_BOUNDARY_WORDS))
                if not ok:
                    errors.append((t.line, "D2 SET statement inside DO body (only UPDATE ... SET is allowed)"))
            elif name == "SET_CONFIG":
                arg = toks[idx + 2] if idx + 2 < len(toks) else None
                if not (nxt is not None and nxt.kind == "op" and nxt.value == "(" and
                        arg is not None and arg.kind == "string" and
                        arg.value.lower().startswith("rtest.")):
                    errors.append((t.line, "D3 set_config only allowed with a literal 'rtest.*' name"))
            elif name == "DO" and t.kind == "word":
                if _name(nxt) not in ("NOTHING", "UPDATE"):
                    errors.append((t.line, "D6 nested DO block inside DO body"))
        prev = t
    return errors


def _check_statement_allowlist(toks):
    """D7: every PL/pgSQL statement must start with an allowed form."""
    errors = []
    n = len(toks)
    i = 0
    mode = "start"        # start | stmt | header | case_sel | declare
    depth = 0

    def is_op(k, ch):
        return k < n and toks[k].kind == "op" and toks[k].value == ch

    while i < n:
        t = toks[i]
        name = _name(t)
        if t.kind == "op" and t.value in "([":
            depth += 1
        elif t.kind == "op" and t.value in ")]":
            depth = max(0, depth - 1)

        if mode == "start":
            if t.kind == "op" and t.value == ";":
                i += 1
                continue
            if is_op(i, "<") and is_op(i + 1, "<"):           # <<label>>
                j = i + 2
                while j < n and not (is_op(j, ">") and is_op(j + 1, ">")):
                    j += 1
                i = j + 2
                continue
            if t.kind == "word" and name in OPENER_WORDS:
                i += 1
                continue
            if t.kind == "word" and name == "DECLARE":
                mode = "declare"
                i += 1
                continue
            if t.kind == "word" and name in HEADER_WORDS:
                mode, depth = "header", 0
                i += 1
                continue
            if t.kind == "word" and name == "CASE":
                mode, depth = "case_sel", 0
                i += 1
                continue
            if t.kind == "word" and (name == "END" or name in SIMPLE_STATEMENT_WORDS):
                mode, depth = "stmt", 0
                i += 1
                continue
            # Assignment:  name [.name | [..]]* := ...   (or = )
            if t.kind in ("word", "qident") and not (t.kind == "word" and name in RESERVED_NOT_ASSIGNABLE):
                j, d = i + 1, 0
                while j < n:
                    tj = toks[j]
                    if tj.kind == "op" and tj.value == "[":
                        d += 1
                    elif tj.kind == "op" and tj.value == "]":
                        d -= 1
                    elif d == 0 and tj.kind == "op" and tj.value == ".":
                        pass
                    elif d == 0 and tj.kind in ("word", "qident") and toks[j - 1].kind == "op" \
                            and toks[j - 1].value == ".":
                        pass
                    elif d > 0:
                        pass
                    else:
                        break
                    j += 1
                if (is_op(j, ":") and is_op(j + 1, "=")) or is_op(j, "="):
                    mode, depth = "stmt", 0
                    i = j
                    continue
            errors.append((t.line, "D7 statement not allowed inside DO body: %s" % t.text))
            # Skip to the end of this statement to avoid cascades.
            mode, depth = "stmt", 0
            i += 1
            continue

        if mode == "stmt":
            if t.kind == "op" and t.value == ";":
                mode = "start"
        elif mode == "header":
            if depth == 0 and t.kind == "word" and name in ("THEN", "LOOP"):
                mode = "start"
        elif mode == "case_sel":
            if depth == 0 and t.kind == "word" and name == "WHEN":
                mode = "header"
        elif mode == "declare":
            if t.kind == "word" and name == "BEGIN":
                mode = "start"
        i += 1
    return errors


def check_do_body(body, base_line):
    try:
        toks = lex(body, base_line)
    except CheckError as e:
        return [(e.line, e.message + " (inside DO body)")]
    return _check_token_rules(toks) + _check_statement_allowlist(toks)


def check_statement(stmt):
    first = stmt[0]
    w = _words(stmt)
    up = [x for x in w]
    n = len(stmt)

    # DO [LANGUAGE plpgsql] $body$ [LANGUAGE plpgsql]
    if up[0] == "DO":
        rest = stmt[1:]
        dollars = [t for t in rest if t.kind == "dollar"]
        others = [t for t in rest if t.kind != "dollar"]
        if len(dollars) != 1:
            return [(first.line, "DO must have exactly one $tag$-quoted body")]
        if others:
            if not (len(others) == 2 and others[0].kind == "word" and others[0].value == "LANGUAGE"
                    and others[1].kind == "word" and others[1].value == "PLPGSQL"):
                return [(first.line, "DO may only be LANGUAGE plpgsql")]
            # LANGUAGE clause must be contiguous (before or after the body)
            pos = [rest.index(o) for o in others]
            if pos[1] != pos[0] + 1:
                return [(first.line, "malformed DO statement")]
        d = dollars[0]
        return check_do_body(d.value, d.body_line)

    # RESET ROLE
    if up[0] == "RESET":
        if n == 2 and up[1] == "ROLE":
            return []
        return [(first.line, "only RESET ROLE is allowed")]

    if up[0] == "SET":
        # SET LOCAL ROLE <role>
        if n == 4 and up[1] == "LOCAL" and up[2] == "ROLE" and stmt[3].kind == "word":
            if stmt[3].value.lower() in ALLOWED_ROLES:
                return []
            return [(first.line, "SET LOCAL ROLE %s is not allowed" % stmt[3].text)]
        # SET LOCAL request.jwt.claims = '<literal>'
        if (n == 9 and up[1] == "LOCAL" and up[2] == "REQUEST" and stmt[3].value == "."
                and up[4] == "JWT" and stmt[5].value == "." and up[6] == "CLAIMS"
                and ((stmt[7].kind == "op" and stmt[7].value == "=") or up[7] == "TO")
                and stmt[8].kind == "string"):
            err = _check_claims_literal(stmt[8])
            return [(first.line, err)] if err else []
        return [(first.line, "SET statement not allowed (only SET LOCAL ROLE <role> "
                             "and SET LOCAL request.jwt.claims = '<literal>')")]

    label = " ".join(t.text for t in stmt[:3])
    return [(first.line, "top-level statement not allowed: %s ..." % label)]


def check_text(src):
    """Return a list of (line, message) violations for one file's text."""
    errors = []
    for lineno, line in enumerate(src.splitlines(), 1):
        if "\\" in line:
            errors.append((lineno, "R1 backslash found (psql meta-commands are not allowed)"))
        low = line.lower()
        for bad in FORBIDDEN_SUBSTRINGS:
            if bad in low:
                errors.append((lineno, "R2 reference to runner guard object '%s'" % bad))
    try:
        toks = lex(src)
    except CheckError as e:
        errors.append((e.line, e.message))
        return errors
    for stmt in split_statements(toks):
        errors.extend(check_statement(stmt))
    return errors


def main(argv):
    if len(argv) < 2:
        print("usage: check_sql_safety.py FILE.sql [FILE.sql ...]", file=sys.stderr)
        return 2
    failed = 0
    for path in argv[1:]:
        try:
            with open(path, "r", encoding="utf-8", newline="") as fh:
                src = fh.read()
        except (OSError, UnicodeDecodeError) as e:
            print("REJECT %s: cannot read as UTF-8 text (%s)" % (path, e.__class__.__name__))
            failed += 1
            continue
        errs = check_text(src)
        if errs:
            failed += 1
            for line, msg in errs:
                print("REJECT %s:%d: %s" % (path, line, msg))
        else:
            print("OK     %s" % path)
    print("%d file(s) checked, %d rejected" % (len(argv) - 1, failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
