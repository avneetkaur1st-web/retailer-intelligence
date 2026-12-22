#!/usr/bin/env python3
"""
Offline negative tests of the Stage 3B definition comparison (T02).

    python3 -I -B attestation_3b_negative.py SUPPORT_DIR MIGRATIONS_DIR [--verbose]

NOTHING HERE CONNECTS OR EXECUTES SQL. The "database" is a fixture in memory: a small
model of the catalog that understands the statement forms of migrations 002 to 004 and
013 to 015. Two copies are compared, as T02 does on PostgreSQL:
  public   the migrations, then ONE deliberate change (the disposable fixture)
  rt_ref   the reference statements taken from the generated T02 file
Which facts are compared, for which tables and columns, and what is left out is READ FROM
the generated T02 text. Every part of its query must be one of the KNOWN parts below,
letter for letter, or the suite stops; a part that is missing is not evaluated, so the
changes that only it can notice stay unnoticed and the suite fails.

What this proves: the scope and the filters of T02 notice these changes. What it cannot
prove: that PostgreSQL evaluates the query as the model does (deparsing, catalog content,
SQL errors). Only a rolled-back run on the test project can show that.
"""

import copy
import glob
import hashlib
import importlib.util
import os
import re
import sys


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Incomplete(Exception):
    """The generated comparison is not the one that this suite knows."""


squash = lambda text: " ".join(text.split())
short = lambda text: hashlib.sha256(squash(text).encode()).hexdigest()[:16]
ALL = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN")
APP_ROLES = ("anon", "authenticated", "service_role")


def split_top(text):
    """Splits at commas outside brackets and quotes."""
    out, depth, start, quote = [], 0, 0, False
    for i, c in enumerate(text):
        if c == "'":
            quote = not quote
        elif not quote and c == "(":
            depth += 1
        elif not quote and c == ")":
            depth -= 1
        elif not quote and c == "," and depth == 0:
            out.append(text[start:i].strip())
            start = i + 1
    return [x for x in out + [text[start:].strip()] if x]


def bracket(text, start):
    """Returns the content of the bracket that opens at start, and the position after it."""
    depth, quote = 0, False
    for i in range(start, len(text)):
        if text[i] == "'":
            quote = not quote
        elif not quote and text[i] == "(":
            depth += 1
        elif not quote and text[i] == ")":
            depth -= 1
            if depth == 0:
                return text[start + 1:i], i + 1
    raise ValueError("unbalanced: " + text[:80])


# ---------------------------------------------------------------- the fixture model

class Catalog:
    def __init__(self):
        self.tables, self.functions, self.views, self.sequences, self.units = {}, {}, {}, {}, {}

    def table(self, name):
        schema, _, short_name = name.partition(".")
        return self.tables[(schema, short_name)]

    def new_table(self, schema, name):
        t = {"columns": {}, "constraints": {}, "indexes": {}, "triggers": {}, "policies": {}, "rls": False,
             "force": False, "owner": "postgres", "acl": {}, "colacl": {}}
        if schema == "public":    # default privileges of the test project for tables of postgres
            t["acl"] = {r: {"REFERENCES", "TRIGGER", "TRUNCATE", "MAINTAIN"} for r in APP_ROLES}
        self.tables[(schema, name)] = t
        return t

    @staticmethod
    def constraint(table_name, t, name, text):
        """Adds one constraint; UNIQUE and PRIMARY KEY also have an index."""
        valid = not text.endswith(" NOT VALID")
        if name is None:
            columns = re.match(r"(?:FOREIGN KEY|UNIQUE|PRIMARY KEY) ?\(([^)]*)\)", text)
            middle = "_" + "_".join(c.strip() for c in columns.group(1).split(",")) if columns else ""
            kind = {"C": "check", "F": "fkey", "U": "key", "P": "pkey"}[text[0]]
            stem = "%s%s_%s" % (table_name, "" if kind == "pkey" else middle, kind)
            name, n = stem, 0
            while name in t["constraints"]:
                n += 1
                name = "%s%d" % (stem, n)
        assert name not in t["constraints"], name
        t["constraints"][name] = [valid, text]
        if text.startswith(("UNIQUE", "PRIMARY KEY")):
            t["indexes"][name] = [True, True, "index of " + text]

    def add_column(self, table_name, t, text):
        name, rest = text.split(" ", 1)
        plain = rest
        for word in ("CHECK", "REFERENCES"):
            m = re.search(r"\b%s\b" % word, plain)
            if m and word == "CHECK":
                inner, end = bracket(plain, plain.index("(", m.start()))
                self.constraint(table_name, t, "%s_%s_check" % (table_name, name), "CHECK (%s)" % inner)
                plain = squash(plain[:m.start()] + plain[end:])
            elif m:
                self.constraint(table_name, t, "%s_%s_fkey" % (table_name, name),
                                "FOREIGN KEY (%s) %s" % (name, plain[m.start():]))
                plain = plain[:m.start()].strip()
        if "PRIMARY KEY" in plain:
            self.constraint(table_name, t, None, "PRIMARY KEY (%s)" % name)
            plain = squash(plain.replace("PRIMARY KEY", "NOT NULL"))
        t["columns"][name] = plain

    @staticmethod
    def types(arguments):
        """'p_a uuid, p_b text DEFAULT NULL' or 'uuid, text' -> ('uuid', 'text')"""
        out = []
        for a in split_top(arguments):
            words = re.split(r" DEFAULT ", a)[0].split()
            out.append(words[-1])
        return tuple(out)

    def function(self, reference):
        m = re.match(r"(\w+)\.(\w+)\((.*)\)$", reference)
        return self.functions[(m.group(1), m.group(2), self.types(m.group(3)))]

    def apply(self, statement):
        s = squash(statement)
        m = re.match(r"CREATE (OR REPLACE )?FUNCTION (\w+)\.(\w+)(?=\()", s)
        if m:
            arguments, end = bracket(s, m.end())
            body = re.search(r"\bAS (\$\w*\$)(.*)\1\Z", statement, re.S)
            header = squash(statement[:body.start()])
            header = header[end:]
            key = (m.group(2), m.group(3), self.types(arguments))
            old = self.functions.get(key)
            assert old is None or m.group(1), "function exists: %s" % (key,)
            volatile = re.search(r"\b(IMMUTABLE|STABLE|VOLATILE)\b", header)
            self.functions[key] = {
                "source": body.group(2), "arguments": arguments,
                "result": re.match(r" RETURNS (.*?) (?=LANGUAGE|VOLATILE|STABLE|IMMUTABLE|SECURITY|SET|STRICT)", header + " SET").group(1),
                "settings": " ".join(sorted("%s=%s" % x for x in re.findall(r"SET (\w+) = '([^']*)'", header))),
                "kind": "%s %s definer=%s strict=%s" % (
                    re.search(r"LANGUAGE (\w+)", header).group(1), volatile.group(1) if volatile else "VOLATILE",
                    "SECURITY DEFINER" in header, "STRICT" in header),
                "owner": old["owner"] if old else "postgres",
                "privileges": old["privileges"] if old else {"PUBLIC": {"EXECUTE"}}}
            return
        m = re.match(r"CREATE TABLE (?:IF NOT EXISTS )?(\w+)\.(\w+) ?(?=\()", s)
        if m:
            t = self.new_table(m.group(1), m.group(2))
            inside, _ = bracket(s, m.end())
            like = re.match(r"LIKE (\w+\.\w+)$", inside)
            if like:
                t["columns"] = dict(self.table(like.group(1))["columns"])
                return
            for element in split_top(inside):
                named = re.match(r"CONSTRAINT (\w+) (.*)", element)
                if named:
                    self.constraint(m.group(2), t, named.group(1), named.group(2))
                elif re.match(r"(CHECK|FOREIGN KEY|UNIQUE|PRIMARY KEY)\b", element):
                    self.constraint(m.group(2), t, None, element)
                else:
                    self.add_column(m.group(2), t, element)
            return
        m = re.match(r"ALTER TABLE (\w+)\.(\w+) (.*)", s)
        if m:
            t = self.tables[(m.group(1), m.group(2))]
            for action in split_top(m.group(3)):
                self.alter(m.group(1), m.group(2), t, action)
            return
        m = re.match(r"CREATE (UNIQUE )?INDEX (?:IF NOT EXISTS )?(\w+) ON (\w+\.\w+) ?(.*)", s)
        if m:
            self.table(m.group(3))["indexes"][m.group(2)] = [True, bool(m.group(1)), m.group(4)]
            return
        m = re.match(r"CREATE (?:CONSTRAINT )?TRIGGER (\w+) .*?\bON (\w+\.\w+) ", s)
        if m:
            t = self.table(m.group(2))
            assert m.group(1) not in t["triggers"], m.group(1)
            t["triggers"][m.group(1)] = ["O", s.replace(" ON rt_ref.", " ON public.")]
            return
        m = re.match(r"CREATE POLICY (\w+) ON (\w+\.\w+) (.*)", s)
        if m:
            t = self.table(m.group(2))
            assert m.group(1) not in t["policies"], m.group(1)
            t["policies"][m.group(1)] = m.group(3)
            return
        m = re.match(r"DROP (TRIGGER|POLICY) (IF EXISTS )?(\w+) ON (\w+\.\w+)$", s)
        if m:
            items = self.table(m.group(4))["triggers" if m.group(1) == "TRIGGER" else "policies"]
            assert m.group(2) or m.group(3) in items, m.group(3)
            items.pop(m.group(3), None)
            return
        m = re.match(r"DROP INDEX public\.(\w+)$", s)
        if m:
            assert 1 == sum(t["indexes"].pop(m.group(1), None) is not None for t in self.tables.values()), s
            return
        m = re.match(r"DROP FUNCTION (.*) CASCADE$", s)
        if m:
            schema, name = re.match(r"(\w+)\.(\w+)", m.group(1)).groups()
            self.function(m.group(1))
            del self.functions[(schema, name, self.types(bracket(m.group(1), m.group(1).index("("))[0]))]
            for t in self.tables.values():
                t["triggers"] = {k: v for k, v in t["triggers"].items() if "FUNCTION %s.%s()" % (schema, name) not in v[1]}
            return
        m = re.match(r"ALTER FUNCTION (\w+\.\w+\(.*\)) (OWNER TO (\w+)|SECURITY (?:DEFINER|INVOKER)|RESET ALL)$", s)
        if m:
            f = self.function(m.group(1))
            if m.group(3):
                f["owner"] = m.group(3)
            elif m.group(2) == "RESET ALL":
                f["settings"] = ""
            else:
                f["kind"] = re.sub(r"definer=\w+", "definer=%s" % ("DEFINER" in m.group(2)), f["kind"])
            return
        m = re.match(r"CREATE (?:OR REPLACE )?VIEW (\w+)\.(\w+) (?:WITH \((.*?)\) )?AS (.*)", s)
        if m:
            self.views[(m.group(1), m.group(2))] = [m.group(3), m.group(4)]
            return
        m = re.match(r"INSERT INTO (\w+)\.inventory_units ?\([^)]*\) VALUES (.*)", s)
        if m:
            for row in split_top(m.group(2)):
                code, dimension, factor = split_top(row[1:-1])
                self.units[(m.group(1), code)] = (dimension, factor)
            return
        if re.match(r"(GRANT|REVOKE) ", s):
            self.privilege(s)
            return
        if s in ("BEGIN", "COMMIT") or re.match(r"(SET LOCAL|LOCK TABLE|DO \$|UPDATE public\.inventory_movements AS m SET movement_seq"
                                                r"|SELECT pg_catalog\.setval|CREATE SCHEMA rt_ref$)", s):
            return
        raise ValueError("the fixture model does not know: " + s[:100])

    def alter(self, schema, name, t, action):
        m = re.match(r"ADD COLUMN (.*)", action)
        if m:
            return self.add_column(name, t, m.group(1))
        m = re.match(r"DROP COLUMN (\w+)$", action)
        if m:
            del t["columns"][m.group(1)]
            t["colacl"].pop(m.group(1), None)
            return None
        m = re.match(r"ADD CONSTRAINT (\w+) (.*)", action)
        if m:
            return self.constraint(name, t, m.group(1), m.group(2))
        m = re.match(r"DROP CONSTRAINT (\w+)$", action)
        if m:
            del t["constraints"][m.group(1)]
            t["indexes"].pop(m.group(1), None)
            return None
        m = re.match(r"ALTER COLUMN (\w+) (.*)", action)
        if m:
            t["columns"][m.group(1)] += " / " + m.group(2)
            if "AS IDENTITY" in m.group(2):
                self.sequences[(schema, "%s_%s_seq" % (name, m.group(1)))] = {}
            return None
        m = re.match(r"(DISABLE|ENABLE) TRIGGER (\w+)$", action)
        if m:
            t["triggers"][m.group(2)][0] = "D" if m.group(1) == "DISABLE" else "O"
            return None
        m = re.match(r"OWNER TO (\w+)$", action)
        if m:
            t["owner"] = m.group(1)
            return None
        simple = {"ENABLE ROW LEVEL SECURITY": ("rls", True), "DISABLE ROW LEVEL SECURITY": ("rls", False),
                  "FORCE ROW LEVEL SECURITY": ("force", True)}
        key, value = simple[action]
        t[key] = value
        return None

    def privilege(self, s):
        m = re.match(r"(GRANT|REVOKE) (.*?) ON (TABLE |FUNCTION |SEQUENCE |SCHEMA )?(.*) (?:TO|FROM) ([\w, ]+?)( WITH GRANT OPTION)?$", s)
        grant, what, kind = m.group(1) == "GRANT", m.group(2), (m.group(3) or "TABLE ").strip()
        if kind == "SCHEMA":
            return
        roles = [r.strip() for r in m.group(5).split(",")]
        items = []    # (privilege, columns or None)
        for part in split_top(what):
            p = re.match(r"(\w+)(?: PRIVILEGES)? ?(?:\((.*)\))?$", part)
            words = {"TABLE": ALL, "FUNCTION": ("EXECUTE",), "SEQUENCE": ("USAGE", "SELECT", "UPDATE")}[kind] \
                if p.group(1) == "ALL" else (p.group(1),)
            items += [(w, split_top(p.group(2)) if p.group(2) else None) for w in words]
        suffix = "*" if m.group(6) else ""
        for target in split_top(m.group(4)):
            if kind == "FUNCTION":
                acl, columns = self.function(target)["privileges"], None
            elif kind == "SEQUENCE":
                acl, columns = self.sequences[tuple(target.split("."))], None
            elif tuple(target.split(".")) in self.views:
                continue    # privileges of the view are not modelled: T02 does not compare them
            else:
                acl, columns = self.table(target)["acl"], self.table(target)["colacl"]
            for role in roles:
                for word, only in items:
                    places = [acl] if only is None else [columns.setdefault(c, {}) for c in only]
                    if only is not None:
                        assert all(c in self.table(target)["columns"] for c in only), s
                    if grant:
                        for place in places:
                            place.setdefault(role, set()).add(word + suffix)
                    else:
                        if only is None and columns is not None:    # also ends the column privileges
                            places = [acl] + list(columns.values())
                        for place in places:
                            place.get(role, set()).difference_update({word, word + "*"})


def acl_text(acl):
    return " ".join("%s:%s" % (r, p) for r in sorted(acl) for p in sorted(acl[r]))


# --------------------------------------------- the comparison, read from the T02 text

def f_function(cat, schema, scope, aspects):
    for (s, name, _), f in cat.functions.items():
        if s == schema and name in scope["functions"]:
            for a in aspects:
                yield "function %s(%s)" % (name, re.sub(r" DEFAULT [^,]*", "", f["arguments"])), a, \
                    acl_text(f[a]) if a == "privileges" else f[a]


def per_table(get):
    def facts(cat, schema, scope, aspects):
        for name in scope["tables"]:
            t = cat.tables.get((schema, name))
            if t is not None and (scope["only"] is None or name in scope["only"] or scope["columns"] is not None):
                yield from get(name, t, scope)
    return facts


def columns(name, t, scope):
    for c, text in t["columns"].items():
        if name in scope["only"] or "%s.%s" % (name, c) in scope["columns"]:
            yield "column %s.%s" % (name, c), "definition", text


KNOWN = {    # fingerprint of one part of the query, without its lists -> (sides, facts)
    "82227c7445567e9e": (("rt_ref",), f_function),
    "070a71b38d1fdb4f": (("public",), f_function),
    "e6880272581aa279": (("rt_ref", "public"), per_table(lambda n, t, s: (("trigger %s.%s" % (n, k), "definition", " ".join(v)) for k, v in t["triggers"].items()))),
    "c1c66d5d3b81862d": (("rt_ref", "public"), per_table(columns)),
    "749259504201e047": (("rt_ref", "public"), per_table(lambda n, t, s: (("constraint %s.%s" % (n, k), "definition", str(v)) for k, v in t["constraints"].items()))),
    "fa4acffc9b0c90de": (("rt_ref", "public"), per_table(lambda n, t, s: (("index %s.%s" % (n, k), "definition", str(v)) for k, v in t["indexes"].items()))),
    "11fc217ca247b247": (("rt_ref", "public"), per_table(lambda n, t, s: [("table " + n, "owner and row level security", "%s %s %s" % (t["owner"], t["rls"], t["force"]))])),
    "4e9ceb41e00117b4": (("rt_ref", "public"), per_table(lambda n, t, s: (("policy %s.%s" % (n, k), "definition", v) for k, v in t["policies"].items()))),
    "43c9cb17933e606a": (("rt_ref", "public"), per_table(lambda n, t, s: [("table " + n, "privileges", acl_text(t["acl"]))])),
    "3d82465e99f5185d": (("rt_ref", "public"), per_table(lambda n, t, s: (("column %s.%s" % (n, k), "privileges", acl_text(v)) for k, v in t["colacl"].items() if acl_text(v)))),
    "2728b67556d8efb9": (("rt_ref", "public"), lambda cat, schema, scope, aspects: [("sequence " + n, "privileges", acl_text(a)) for (s, n), a in cat.sequences.items() if s == schema]),
    "21f3e690135d897c": (("rt_ref", "public"), lambda cat, schema, scope, aspects: [("view " + n, "definition", str(v)) for (s, n), v in cat.views.items() if s == schema]),
    "334d87fbbf678a26": (("rt_ref",), lambda cat, schema, scope, aspects: [("unit " + c, "values", " ".join(v)) for (s, c), v in cat.units.items() if s == schema]),
    "2717ca950c30ce9c": (("public",), lambda cat, schema, scope, aspects: [("unit " + c, "values", " ".join(v)) for (s, c), v in cat.units.items() if s == schema]),
}
KNOWN_HEAD, KNOWN_TAIL, KNOWN_HELPERS = "f3283e35dfeac36c", "f16f8ce2d47b8b61", ("5d95e94822b482cc", "085fee99a5c47102")
ASPECTS = ("source", "arguments", "result", "settings", "kind", "owner", "privileges")


class Comparison:
    """The scope and the filters of one generated T02 text."""

    def __init__(self, base, sql):
        statements = base.split_statements(sql)
        self.reference, helpers, attest = [], [], []
        for s in statements:
            if re.match(r"CREATE FUNCTION rt_ref\.(acl_text|function_facts)\(", squash(s)):
                helpers.append(s)
            elif s.startswith("DO $attest$"):
                attest.append(s)
            elif not s.startswith("DO "):
                self.reference.append(s)
        if len(attest) != 1:
            raise Incomplete("the comparison itself is missing")
        text = "\n".join(line for line in attest[0].split("\n") if not line.strip().startswith("--"))
        lists = lambda t: [re.findall(r"'([^']*)'", x) for x in re.findall(r"ARRAY\[([^\]]*)\]", t)]
        bare = lambda t: re.sub(r"ARRAY\[[^\]]*\]", "ARRAY[]", t)
        try:
            head, rest = text.split("facts AS (", 1)
            facts, tail = rest.split("), compared AS (", 1)
        except ValueError:
            raise Incomplete("the query has another structure")
        self.tables = lists(head)[0] if lists(head) else []
        self.unknown, self.parts, self.seen, self.built = [], [], [], None
        if short(bare(head)) != KNOWN_HEAD:
            self.unknown.append("head " + short(bare(head)))
        for part in re.split(r"\bUNION ALL\b", facts):
            key = short(bare(part))
            self.seen.append(key)
            if key not in KNOWN:
                self.unknown.append("part %s: %s" % (key, squash(part)[:110]))
                continue
            found = lists(part)
            self.parts.append((key, {"tables": self.tables, "only": found[0] if found else None,
                                     "columns": found[1] if len(found) > 1 else None}))
        # Both filters: what is left out of the result.
        self.filters = []

        def take(m):
            self.filters.append((m.group("side") is not None, re.compile(m.group("re")),
                                 re.findall(r"'([^']*)'", m.group("but") or "")))
            return "FILTER"
        tail = re.sub(r"AND NOT \((?P<side>NOT c\.wanted AND )?c\.object ~ '(?P<re>[^']*)'"
                      r"(?:\s+AND c\.object NOT IN \((?P<but>[^)]*)\))?\)", take, tail)
        if short(tail) != KNOWN_TAIL:
            self.unknown.append("tail " + short(tail))
        self.helper_keys = tuple(short(re.sub(r"\('\w+', ", "(ASPECT, ", h)) for h in helpers)
        if self.helper_keys != KNOWN_HELPERS:
            self.unknown.append("helpers %s" % (self.helper_keys,))
        self.aspects = [a for a in ASPECTS if any("('%s', " % a in h for h in helpers)]

    def run(self, installed):
        """Returns the set of (word, object, aspect) that T02 would report."""
        # The reference copies the columns of the older tables (LIKE), so it depends on them.
        columns_now = {k: dict(t["columns"]) for k, t in installed.tables.items()}
        if self.built is None or self.built[0] != columns_now:
            cat = copy.deepcopy(installed)
            for s in self.reference:
                cat.apply(s)
            assert all(cat.tables[k] == t for k, t in installed.tables.items()), "the reference changes public"
            self.built = (columns_now, cat)
        reference = self.built[1]
        functions = {n for (s, n, _) in reference.functions if s == "rt_ref"}
        sides = {"rt_ref": {}, "public": {}}
        for key, scope in self.parts:
            schemas, facts = KNOWN[key]
            for schema in schemas:
                side = reference if schema == "rt_ref" else installed
                for obj, aspect, value in facts(side, schema, dict(scope, functions=functions), self.aspects):
                    sides[schema][(obj, aspect)] = value
        want, have, out = sides["rt_ref"], sides["public"], set()
        for key in set(want) | set(have):
            if key in want and key in have and want[key] == have[key]:
                continue
            if any((not only_unwanted or key not in want) and pattern.search(key[0]) and key[0] not in but
                   for only_unwanted, pattern, but in self.filters):
                continue
            out.add(("MISSING" if key not in have else "UNEXPECTED" if key not in want else "DIFFERENT",) + key)
        return out


# ------------------------------------------------------------------------- the cases

def build_cases(installed, statements_015, before_015):
    """Returns [(group, name, [statements] or function, expected set)] and [the same for known gaps]."""
    cases, gaps = [], []

    def case(group, name, change, *expected):
        cases.append((group, name, change, frozenset(expected)))

    D = "definition"
    public = {n: t for (s, n), t in installed.tables.items() if s == "public"}
    made = [squash(s) for s in statements_015]
    label = lambda k: "function %s(%s)" % (k[1], re.sub(r" DEFAULT [^,]*", "", installed.functions[k]["arguments"]))

    # Functions that 015 creates or replaces
    for key, f in sorted(installed.functions.items()):
        if not any(re.match(r"CREATE (OR REPLACE )?FUNCTION public\.%s\(" % key[1], s) for s in made):
            continue
        ref, obj, title = "public.%s(%s)" % (key[1], ",".join(key[2])), label(key), "%s/%d" % (key[1], len(key[2]))
        lost = [("MISSING", "trigger %s.%s" % (n, k), D) for n, t in public.items() for k, v in t["triggers"].items()
                if "FUNCTION public.%s()" % key[1] in v[1]]
        case("function", title + " missing", ["DROP FUNCTION %s CASCADE" % ref], *lost, *[("MISSING", obj, a) for a in ASPECTS])

        def source(new, key=key):
            def change(cat):
                cat.functions[key]["source"] = new(cat.functions[key]["source"])
            return change
        case("function", title + " other body", source(lambda b: "\nBEGIN RETURN NULL; END;\n"), ("DIFFERENT", obj, "source"))
        case("function", title + " one character", source(lambda b: b[:-1] + " " + b[-1]), ("DIFFERENT", obj, "source"))
        case("function", title + " owner", ["ALTER FUNCTION %s OWNER TO service_role" % ref], ("DIFFERENT", obj, "owner"))
        case("function", title + " settings", ["ALTER FUNCTION %s RESET ALL" % ref], ("DIFFERENT", obj, "settings"))
        other = "INVOKER" if "definer=True" in f["kind"] else "DEFINER"
        case("function", title + " security", ["ALTER FUNCTION %s SECURITY %s" % (ref, other)], ("DIFFERENT", obj, "kind"))
        for role in ("anon", "PUBLIC"):
            case("function", "%s open to %s" % (title, role), ["GRANT EXECUTE ON FUNCTION %s TO %s" % (ref, role)],
                 ("DIFFERENT", obj, "privileges"))
        if "EXECUTE" in f["privileges"].get("authenticated", ()):
            case("function", title + " closed to the app", ["REVOKE ALL ON FUNCTION %s FROM authenticated" % ref],
                 ("DIFFERENT", obj, "privileges"))
        old = before_015.functions.get(key)
        if old:
            changed = [("DIFFERENT", obj, a) for a in ASPECTS if old[a] != f[a]]
            case("function", title + " version before 015", lambda cat, key=key, old=old: cat.functions.update({key: copy.deepcopy(old)}), *changed)
        case("function", title + " extra overload",
             ["CREATE FUNCTION public.%s(p_extra point) RETURNS void LANGUAGE sql AS $$SELECT$$" % key[1]],
             *[("UNEXPECTED", "function %s(p_extra point)" % key[1], a) for a in ASPECTS])

    # Triggers of 015, and every other trigger of the compared tables
    compared = ("products", "inventory_movements", "reorder_queue_items", "businesses", "sale_items", "inventory_import_batches",
                "product_cost_changes", "inventory_units", "product_purchase_units", "stock_receipts")
    for table in compared:
        t, on = public[table], "public." + table
        for name, (_, text) in sorted(t["triggers"].items()):
            obj = "trigger %s.%s" % (table, name)
            drop = "DROP TRIGGER %s ON %s" % (name, on)
            case("trigger", obj + " missing", [drop], ("MISSING", obj, D))
            case("trigger", obj + " switched off", ["ALTER TABLE %s DISABLE TRIGGER %s" % (on, name)], ("DIFFERENT", obj, D))
            case("trigger", obj + " other function", [drop, re.sub(r"FUNCTION public\.\w+\(", "FUNCTION public.other(", text)],
                 ("DIFFERENT", obj, D))
            events = re.sub(r"BEFORE .*? ON ", "BEFORE DELETE ON ", text) if "BEFORE" in text \
                else text.replace("INITIALLY DEFERRED", "INITIALLY IMMEDIATE").replace("AFTER INSERT ON", "AFTER DELETE ON")
            case("trigger", obj + " other timing", [drop, events], ("DIFFERENT", obj, D))
        group = "extra trigger on sale_items" if table == "sale_items" else "extra trigger"
        for title, name, form in (
                ("before insert, runs first", "aaa_first", "CREATE TRIGGER %s BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION public.other()"),
                ("before insert, runs last", "zzz_last", "CREATE TRIGGER %s BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION public.other()"),
                ("after insert", "extra_after", "CREATE TRIGGER %s AFTER INSERT ON %s FOR EACH ROW EXECUTE FUNCTION public.other()"),
                ("before update", "extra_update", "CREATE TRIGGER %s BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION public.other()"),
                ("statement level", "extra_statement", "CREATE TRIGGER %s BEFORE INSERT ON %s FOR EACH STATEMENT EXECUTE FUNCTION public.other()"),
                ("constraint trigger", "extra_deferred", "CREATE CONSTRAINT TRIGGER %s AFTER INSERT ON %s DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.other()"),
                ("known function under another name", "trg_copy", "CREATE TRIGGER %s BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION public.guard_sale_product_classification()")):
            if table != "sale_items" and title not in ("before insert, runs first", "after insert"):
                continue
            case(group, "%s: %s" % (table, title), [form % (name, on)], ("UNEXPECTED", "trigger %s.%s" % (table, name), D))
        case(group, "%s: switched-off extra trigger" % table,
             ["CREATE TRIGGER extra_off BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION public.other()" % on,
              "ALTER TABLE %s DISABLE TRIGGER extra_off" % on], ("UNEXPECTED", "trigger %s.extra_off" % table, D))

    # Constraints and indexes that 013 to 015 define
    created = compared[5:]
    for table in compared:
        t, on = public[table], "public." + table
        old = before_015.tables.get(("public", "old:" + table))    # as after 002 to 004
        for name, (_, text) in sorted(t["constraints"].items()):
            if table not in created and name in old["constraints"]:
                continue
            obj, drop = "constraint %s.%s" % (table, name), "ALTER TABLE %s DROP CONSTRAINT %s" % (on, name)
            indexed = text.startswith(("UNIQUE", "PRIMARY KEY"))
            gone = [("MISSING", obj, D)]
            if indexed:
                gone.append(("MISSING", "index %s.%s" % (table, name), D))
            case("constraint", obj + " missing", [drop], *gone)
            add = "ALTER TABLE %s ADD CONSTRAINT %s " % (on, name)
            if text.startswith("CHECK"):
                case("constraint", obj + " always true", [drop, add + "CHECK (true)"], ("DIFFERENT", obj, D))
            elif text.startswith("FOREIGN KEY"):
                weaker = text.replace("ON DELETE RESTRICT", "ON DELETE CASCADE").replace("ON DELETE SET NULL", "ON DELETE CASCADE") \
                    .replace(" DEFERRABLE INITIALLY DEFERRED", "")
                case("constraint", obj + " other action", [drop, add + (weaker if weaker != text else text + " ON DELETE CASCADE")],
                     ("DIFFERENT", obj, D))
            else:
                case("constraint", obj + " fewer columns", [drop, add + "UNIQUE (id)"] if text != "UNIQUE (id)" else [drop], ("DIFFERENT", obj, D),
                     ("DIFFERENT", "index %s.%s" % (table, name), D))
            if not indexed:
                case("constraint", obj + " not validated", [drop, add + text + " NOT VALID"], ("DIFFERENT", obj, D))
        for name, (_, unique, text) in sorted(t["indexes"].items()):
            if name in t["constraints"] or (table not in created and name in old["indexes"]):
                continue
            obj, drop = "index %s.%s" % (table, name), "DROP INDEX public.%s" % name
            word = "UNIQUE " if unique else ""
            case("index", obj + " missing", [drop], ("MISSING", obj, D))
            case("index", obj + " other columns", [drop, "CREATE %sINDEX %s ON %s (id)" % (word, name, on)], ("DIFFERENT", obj, D))
            case("index", obj + " uniqueness", [drop, "CREATE %sINDEX %s ON %s %s" % ("" if unique else "UNIQUE ", name, on, text)], ("DIFFERENT", obj, D))
            if " WHERE " in text:
                case("index", obj + " without its condition", [drop, "CREATE %sINDEX %s ON %s %s" % (word, name, on, text.split(" WHERE ")[0])], ("DIFFERENT", obj, D))

            def invalid(cat, table=table, name=name):
                cat.tables[("public", table)]["indexes"][name][0] = False
            case("index", obj + " invalid", invalid, ("DIFFERENT", obj, D))
        extra = [("constraint", ["ALTER TABLE %s ADD CONSTRAINT extra_check CHECK (false)" % on], ("UNEXPECTED", "constraint %s.extra_check" % table, D)),
                 ("index", ["CREATE UNIQUE INDEX extra_index ON %s (id)" % on], ("UNEXPECTED", "index %s.extra_index" % table, D))]
        for group, change, expected in extra:
            if table in created:
                case(group, "%s: unexpected extra %s" % (table, group), change, expected)
            else:
                gaps.append(("%s: extra %s" % (table, group), change))
        # The definitions that 015 replaces under their old name
        for name, value in (before_015.tables[("public", table)]["constraints"].items() if ("public", table) in before_015.tables else ()):
            if value != t["constraints"].get(name):
                case("constraint", "constraint %s.%s version before 015" % (table, name),
                     ["ALTER TABLE %s DROP CONSTRAINT %s" % (on, name), "ALTER TABLE %s ADD CONSTRAINT %s %s" % (on, name, value[1])],
                     ("DIFFERENT", "constraint %s.%s" % (table, name), D))

    # Columns, row level security, policies and privileges
    for table in compared:
        t, on = public[table], "public." + table
        old = before_015.tables.get(("public", "old:" + table))
        for name in t["columns"]:
            obj, new = "column %s.%s" % (table, name), table in created or name not in old["columns"]
            change = ["ALTER TABLE %s ALTER COLUMN %s SET DEFAULT NULL" % (on, name)]
            if new:
                case("column", obj + " changed", change, ("DIFFERENT", obj, D))
            elif name == "id":
                gaps.append(("%s: an older column changed" % table, change))
        if table in created:
            case("column", table + ": extra column", ["ALTER TABLE %s ADD COLUMN extra text" % on], ("UNEXPECTED", "column %s.extra" % table, D))
        protected = table in created or table in ("businesses", "sale_items")
        rls = ("DIFFERENT", "table " + table, "owner and row level security")
        rows = [("row level security off", ["ALTER TABLE %s DISABLE ROW LEVEL SECURITY" % on], rls),
                ("row level security forced", ["ALTER TABLE %s FORCE ROW LEVEL SECURITY" % on], rls),
                ("other owner", ["ALTER TABLE %s OWNER TO service_role" % on], rls),
                ("extra policy", ["CREATE POLICY extra_open ON %s FOR ALL TO anon USING (true)" % on], ("UNEXPECTED", "policy %s.extra_open" % table, D))]
        for name, text in sorted(t["policies"].items()):
            obj, drop = "policy %s.%s" % (table, name), "DROP POLICY %s ON %s" % (name, on)
            make = lambda x, name=name: "CREATE POLICY %s ON %s %s" % (name, on, x)
            rows.append((name + " missing", [drop], ("MISSING", obj, D)))
            rows.append((name + " for everybody", [drop, make(text.replace("TO authenticated", "TO PUBLIC"))], ("DIFFERENT", obj, D)))
            rows.append((name + " for every command", [drop, make(re.sub(r"FOR \w+", "FOR ALL", text, count=1))], ("DIFFERENT", obj, D)))
            if not text.endswith("USING (true)"):
                rows.append((name + " always true", [drop, make(re.sub(r"(USING|WITH CHECK) \(.*", r"\1 (true)", text))], ("DIFFERENT", obj, D)))
            if " AND " in text:
                rows.append((name + " one condition less", [drop, make(text.replace("owner_user_id = auth.uid() AND ", "", 1))], ("DIFFERENT", obj, D)))
        for title, change, expected in rows:
            title = "%s: %s" % (table, title)
            if protected:
                case("policy and row level security", title, change, expected)
            elif "off" in title or "extra policy" in title:
                gaps.append((title, change))
        acl = ("DIFFERENT", "table " + table, "privileges")
        for role in ("PUBLIC", "anon", "authenticated", "service_role", "another_role"):
            for word in ALL:
                if word in t["acl"].get(role, ()):
                    case("privilege", "%s: %s loses %s" % (table, role, word), ["REVOKE %s ON %s FROM %s" % (word, on, role)], acl,
                         *[(("MISSING" if t["colacl"][c][role] == {word} else "DIFFERENT"), "column %s.%s" % (table, c), "privileges")
                           for c in t["colacl"] if word in t["colacl"][c].get(role, ())])
                    case("privilege", "%s: %s may pass on %s" % (table, role, word), ["GRANT %s ON %s TO %s WITH GRANT OPTION" % (word, on, role)], acl)
                else:
                    case("privilege", "%s: %s gets %s" % (table, role, word), ["GRANT %s ON %s TO %s" % (word, on, role)], acl)
        for name in t["columns"]:
            obj = "column %s.%s" % (table, name)
            for word in ("INSERT", "UPDATE"):
                held = t["colacl"].get(name, {}).get("authenticated", set())
                word_for = "DIFFERENT" if acl_text(t["colacl"].get(name, {})) else "UNEXPECTED"
                if word in held:
                    case("privilege", "%s: authenticated loses %s" % (obj, word), ["REVOKE %s (%s) ON %s FROM authenticated" % (word, name, on)],
                         ("MISSING" if held == {word} else "DIFFERENT", obj, "privileges"))
                else:
                    case("privilege", "%s: authenticated gets %s" % (obj, word), ["GRANT %s (%s) ON %s TO authenticated" % (word, name, on)],
                         (word_for, obj, "privileges"))
                case("privilege", "%s: anon gets %s" % (obj, word), ["GRANT %s (%s) ON %s TO anon" % (word, name, on)], (word_for, obj, "privileges"))

    # The view, the unit rows, the sequence, and a table that is missing altogether
    view = ("public", "v_products_with_aging")
    v = ("DIFFERENT", "view v_products_with_aging", D)
    case("other", "view without security_invoker", lambda cat: cat.views[view].__setitem__(0, None), v)
    case("other", "view with another query", lambda cat: cat.views[view].__setitem__(1, cat.views[view][1] + " WHERE true"), v)
    case("other", "view version before 015", lambda cat: cat.views.update({view: before_015.views[view]}), v)
    case("other", "view missing", lambda cat: cat.views.pop(view), ("MISSING",) + v[1:])
    for (_, code) in [k for k in installed.units if k[0] == "public"]:
        u = ("unit " + code, "values")
        case("other", "unit %s changed" % code, lambda cat, code=code: cat.units.update({("public", code): ("'count'", "7")}), ("DIFFERENT",) + u)
        case("other", "unit %s missing" % code, lambda cat, code=code: cat.units.pop(("public", code)), ("MISSING",) + u)
    case("other", "extra unit", ["INSERT INTO public.inventory_units(code, dimension, base_factor) VALUES ('box','count',12)"],
         ("UNEXPECTED", "unit 'box'", "values"))
    case("other", "sequence open to anon", ["GRANT USAGE ON SEQUENCE public.inventory_movements_movement_seq_seq TO anon"],
         ("DIFFERENT", "sequence inventory_movements_movement_seq_seq", "privileges"))
    for table in ("stock_receipts", "product_purchase_units"):
        t = public[table]
        everything = [("MISSING", "table " + table, a) for a in ("privileges", "owner and row level security")]
        for kind, items in (("column", t["columns"]), ("constraint", t["constraints"]), ("index", t["indexes"]),
                            ("trigger", t["triggers"]), ("policy", t["policies"])):
            everything += [("MISSING", "%s %s.%s" % (kind, table, n), D) for n in items]
        case("other", "table %s missing" % table, lambda cat, table=table: cat.tables.pop(("public", table)), *everything)

    # Known gaps outside this comparison. They must stay listed in the README.
    gaps.append(("body of protect_business_columns", ["CREATE OR REPLACE FUNCTION public.protect_business_columns() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW; END;$$"]))
    gaps.append(("body of prevent_sale_items_mutation", ["CREATE OR REPLACE FUNCTION public.prevent_sale_items_mutation() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW; END;$$"]))
    return cases, gaps


def changed(installed, change):
    cat = copy.deepcopy(installed)
    if callable(change):
        change(cat)
    else:
        for s in change:
            cat.apply(s)
    return cat


def evaluate(comparison, installed, prepared, first_only=False):
    """Returns the cases whose result is not exactly the expected one."""
    failures = []
    clean = comparison.run(installed)
    if clean:
        failures.append("control: the unchanged fixture is reported as different: %s" % sorted(clean)[:5])
    for group, name, cat, expected in prepared:
        if first_only and failures:
            break
        got = comparison.run(cat)
        if got != expected:
            failures.append("%s: %s: not noticed %s, not expected %s"
                            % (group, name, sorted(expected - got)[:3], sorted(got - expected)[:3]))
    return failures


def incomplete_versions(sql):
    """Yields (name, a T02 text in which one thing is no longer compared)."""
    start = sql.index("facts AS (") + len("facts AS (")
    end = sql.index("), compared AS (")
    parts = sql[start:end].split("UNION ALL")
    for i, part in enumerate(parts):
        yield "part %d removed (%s)" % (i + 1, squash(re.sub(r"--[^\n]*", "", part))[:60]), \
            sql[:start] + "UNION ALL".join(parts[:i] + parts[i + 1:]) + sql[end:]
    # Each name removed from each list: compared tables, new tables, protected tables, added columns
    head = sql.index("DO $attest$")
    for m in re.finditer(r"ARRAY\[([^\]]*)\]", sql[head:end]):
        names = re.findall(r"'[^']*'", m.group(1))
        for n in names:
            left = "ARRAY[" + ", ".join(x for x in names if x != n) + "]"
            yield "%s removed from a list of %d" % (n, len(names)), sql[:head + m.start()] + left + sql[head + m.end():]
    for a in ASPECTS:
        new = re.sub(r"\n    \('%s', [^\n]*" % a, "", sql, count=1)
        if a == "privileges":    # the last entry: also remove the comma before it
            new = re.sub(r"(::text\)),(\n  \) AS f\(aspect)", r"\1\2", new)
        yield "function aspect %s removed" % a, new
    old = "'^(constraint|index) (businesses|sale_items)\\.'"
    yield "filter of the previous version (ignores triggers, policies and privileges of both tables)", \
        sql.replace(old, "'^(table|column|constraint|index|trigger|policy) (businesses|sale_items)(\\.|$)'")
    yield "filter that ignores every trigger", sql.replace(old, "'^(trigger|constraint|index) .*'")
    yield "exception list emptied", sql.replace("AND c.object NOT IN ('constraint businesses.businesses_business_model_check')",
                                                "AND c.object NOT IN ('nothing')")
    older = "'^(constraint|index) (products|inventory_movements|reorder_queue_items|businesses)\\.'"
    yield "filter that ignores extra policies", sql.replace(older, "'^(constraint|index|policy) '")
    for table in ("businesses", "sale_items"):
        yield "no reference policies for " + table, re.sub(r"CREATE POLICY \w+\s+ON rt_ref\.%s\b.*?;\n" % table, "", sql, flags=re.S)


def altered_versions(sql):
    """Yields (name, a T02 text whose query was rewritten): must be refused as unknown."""
    yield "differences no longer raise an error", sql.replace("IF v_problems IS NOT NULL THEN", "IF false THEN")
    yield "a fact replaced by a constant", sql.replace("('source', p.prosrc)", "('source', 'same')")
    yield "comparison of values removed", sql.replace("c.want IS NOT DISTINCT FROM c.have", "true")
    yield "trigger state left out", sql.replace("t.tgenabled::text, ", "")
    yield "privileges of anon left out", sql.replace("WHERE x.grantee <> x.grantor", "WHERE x.grantee <> x.grantor AND x.grantee <> 'anon'::regrole")
    yield "query without its facts", sql.replace("facts AS (", "nothing AS (")
    yield "no comparison at all", re.sub(r"DO \$attest\$.*?\$attest\$;", "", sql, flags=re.S)


def main(argv):
    verbose = "--verbose" in argv
    support, migrations = [a for a in argv[1:] if a != "--verbose"]
    base = load(os.path.join(support, "attestation.py"), "attestation")
    generator = load(os.path.join(support, "attestation_3b.py"), "attestation_3b")
    text = {n: open(glob.glob(os.path.join(migrations, n + "_*.sql"))[0], encoding="utf-8").read()
            for n in ("002", "003", "004", "013", "014", "015")}
    sql = generator.generate([text["013"], text["014"], text["015"]], text["002"], text["004"])

    installed = Catalog()
    installed.new_table("public", "profiles")    # made by Stage 0, which is not in the repository; not compared
    for n in ("002", "003", "004"):
        for s in base.split_statements(text[n]):
            installed.apply(s)
    old = {("public", "old:" + name): copy.deepcopy(t) for (_, name), t in installed.tables.items()}
    for n in ("013", "014"):
        for s in base.split_statements(text[n]):
            installed.apply(s)
    before_015 = copy.deepcopy(installed)
    before_015.tables.update(old)
    statements_015 = base.split_statements(text["015"])
    for s in statements_015:
        installed.apply(s)

    failed = 0
    comparison = Comparison(base, sql)
    if comparison.unknown:
        print("FAIL  the comparison has parts that this suite does not know:")
        for u in comparison.unknown:
            print("      | " + u)
        return 1
    if sorted(comparison.seen) != sorted(KNOWN):
        print("FAIL  parts of the comparison are missing: %s" % sorted(set(KNOWN) - set(comparison.seen)))
        failed += 1

    cases, gaps = build_cases(installed, statements_015, before_015)
    prepared = [(g, n, changed(installed, c), e) for g, n, c, e in cases]
    for g, n, cat, e in prepared:
        if not e or vars(cat) == vars(installed):
            print("FAIL  this case tests nothing: %s: %s" % (g, n))
            failed += 1
    failures = evaluate(comparison, installed, prepared)
    for f in failures:
        print("FAIL  " + f)
    failed += len(failures)
    groups = {}
    for g, n, _, _ in prepared:
        groups[g] = groups.get(g, 0) + 1
        if verbose:
            print("CASE  %s: %s" % (g, n))
    for g, n in groups.items():
        print("%s  %d changes: %s" % ("PASS" if not any(f.startswith(g + ": ") for f in failures) else "FAIL", n, g))

    for name, change in gaps:
        cat = changed(installed, change)
        if vars(cat) == vars(installed):
            print("FAIL  this gap changes nothing: " + name)
            failed += 1
        if comparison.run(cat):
            print("FAIL  no longer a gap, update the README: " + name)
            failed += 1
        elif verbose:
            print("GAP   " + name)
    print("INFO  %d documented gaps are still not compared" % len(gaps))

    if not failed:    # an incomplete comparison must make this suite fail
        count = 0
        for name, other in incomplete_versions(sql):
            count += 1
            if other == sql:
                print("FAIL  could not make the incomplete version: " + name)
                failed += 1
                continue
            version = Comparison(base, other)
            found = version.unknown or evaluate(version, installed, prepared, first_only=True)
            if not found:
                print("FAIL  an incomplete comparison passes every case: " + name)
                failed += 1
            elif verbose:
                print("META  %s -> %s" % (name, found[0][:200]))
        print("%s  %d incomplete comparisons make the suite fail" % ("PASS" if not failed else "FAIL", count))
        count = 0
        for name, other in altered_versions(sql):
            count += 1
            try:
                refused = other != sql and bool(Comparison(base, other).unknown)
            except Incomplete:
                refused = True
            if not refused:
                print("FAIL  a rewritten comparison is accepted: " + name)
                failed += 1
        print("%s  %d rewritten comparisons are refused" % ("PASS" if not failed else "FAIL", count))
    print("== %d changes tested, %d failures. No SQL was executed." % (len(prepared), failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
