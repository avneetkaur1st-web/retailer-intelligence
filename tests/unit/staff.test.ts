import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import {
  createEmployee,
  fetchCompensationHistory,
  fetchEmployees,
  setEmployeeCompensation,
  updateEmployeeDetails,
  type StaffClient,
} from '../../src/services/staffService.ts'
import type { CompensationRecord, EmployeeRecord } from '../../src/types/staff.ts'
import { mapStaffError } from '../../src/utils/staffErrors.ts'
import {
  attachSalaries,
  buildCompensationHistory,
  filterEmployees,
  salaryDateFor,
  totalCurrentSalary,
} from '../../src/utils/staffRecords.ts'
import {
  isCalendarDate,
  todayInIndia,
  validateDeactivation,
  validateNewEmployee,
  validateSalaryChange,
} from '../../src/utils/staffValidation.ts'

const BUSINESS = 'b-1'
const TODAY = '2026-12-19'

const FORM = {
  fullName: '  Asha Patil ',
  phone: '+91 98765-43210',
  designation: ' Cashier ',
  joinedOn: '2026-12-01',
  monthlySalary: '1,25,000.50',
  attendanceDeductionsEnabled: false,
}

function employeeRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    business_id: BUSINESS,
    employee_code: `EMP-${id}`,
    full_name: 'Asha Patil',
    phone: null,
    designation: 'Cashier',
    joined_on: '2026-01-01',
    status: 'active',
    deactivated_on: null,
    deactivation_reason: null,
    is_anonymized: false,
    updated_at: '2026-12-01T10:00:00.123456+00:00',
    ...extra,
  }
}

function employee(id: string, extra: Partial<EmployeeRecord> = {}): EmployeeRecord {
  return {
    id,
    businessId: BUSINESS,
    employeeCode: `EMP-${id}`,
    fullName: 'Asha Patil',
    phone: '9876543210',
    designation: 'Cashier',
    joinedOn: '2026-01-01',
    status: 'active',
    deactivatedOn: null,
    deactivationReason: null,
    isAnonymized: false,
    updatedAt: '2026-12-01T10:00:00.123456+00:00',
    ...extra,
  }
}

function comp(
  effectiveFrom: string,
  revision: number,
  paise: bigint | null,
): CompensationRecord {
  return {
    id: `${effectiveFrom}-${revision}`,
    employeeId: '1',
    effectiveFrom,
    revision,
    kind: paise === null ? 'withdrawn' : 'set',
    monthlySalaryPaise: paise,
    attendanceDeductionsEnabled: false,
    reason: null,
    createdAt: '2026-01-01T00:00:00Z',
  }
}

/** In-memory client: records filters and serves pages with a server row cap. */
function fakeReadClient(tables: Record<string, unknown[]>, serverCap = 1000) {
  const filters: unknown[][] = []
  const client = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push([table, column, value])
          return query
        },
        order: () => query,
        range: (from: number, to: number) =>
          Promise.resolve({
            data: tables[table].slice(from, Math.min(to + 1, from + serverCap)),
            error: null,
            status: 200,
          }),
      }
      return query
    },
  }
  return { client: client as unknown as StaffClient, filters }
}

function fakeRpcClient(response: { data?: unknown; error?: unknown; status?: number }) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const client = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args })
      return Promise.resolve({ data: null, error: null, status: 200, ...response })
    },
  }
  return { client: client as unknown as StaffClient, calls }
}

describe('staff validation', () => {
  it('normalizes a new employee and keeps money exact', () => {
    const result = validateNewEmployee(FORM)
    assert.deepEqual(result, {
      ok: true,
      value: {
        fullName: 'Asha Patil',
        phone: '919876543210',
        designation: 'Cashier',
        joinedOn: '2026-12-01',
        monthlySalaryPaise: 12_500_050n,
        attendanceDeductionsEnabled: false,
      },
    })
  })

  it('reports every invalid field at once', () => {
    const result = validateNewEmployee({
      ...FORM,
      fullName: ' ',
      phone: '12ab',
      designation: 'x'.repeat(81),
      joinedOn: '2026-02-30',
      monthlySalary: '10.005',
    })
    assert.equal(result.ok, false)
    assert.deepEqual(result.ok ? [] : Object.keys(result.errors).sort(), [
      'designation',
      'fullName',
      'joinedOn',
      'monthlySalary',
      'phone',
    ])
  })

  it('refuses negative, oversized and non-numeric salaries; allows zero', () => {
    for (const monthlySalary of ['-1', '1000000000', 'abc', '1e5', '']) {
      assert.equal(validateNewEmployee({ ...FORM, monthlySalary }).ok, false)
    }
    assert.equal(validateNewEmployee({ ...FORM, monthlySalary: '0' }).ok, true)
  })

  it('uses the calendar date in India around midnight', () => {
    assert.equal(todayInIndia(new Date('2026-12-18T18:29:59Z')), '2026-12-18')
    assert.equal(todayInIndia(new Date('2026-12-18T18:30:00Z')), '2026-12-19')
    assert.equal(isCalendarDate('2028-02-29'), true)
    assert.equal(isCalendarDate('2026-02-29'), false)
  })

  it('limits salary and leaving dates to the employment period', () => {
    const joined = { joinedOn: '2026-06-01' }
    const change = {
      effectiveFrom: '2026-05-31',
      monthlySalary: '100',
      attendanceDeductionsEnabled: false,
      reason: '',
    }
    assert.equal(validateSalaryChange(change, joined).ok, false)
    assert.equal(
      validateSalaryChange({ ...change, effectiveFrom: '2026-06-01' }, joined).ok,
      true,
    )
    const leave = (deactivatedOn: string) =>
      validateDeactivation({ deactivatedOn, reason: '' }, joined, TODAY).ok
    assert.equal(leave('2026-12-20'), false)
    assert.equal(leave('2026-05-31'), false)
    assert.equal(leave(TODAY), true)
  })
})

describe('salary history', () => {
  it('labels current, scheduled, past, replaced and withdrawn entries', () => {
    const history = buildCompensationHistory(
      [
        comp('2026-01-01', 1, 100n),
        comp('2026-01-01', 2, 150n),
        comp('2026-06-01', 1, 200n),
        comp('2026-09-01', 1, 300n),
        comp('2026-09-01', 2, null),
        comp('2027-01-01', 1, 400n),
      ],
      TODAY,
    )
    assert.deepEqual(
      history.map((h) => [h.id, h.state, h.effectiveTo]),
      [
        ['2027-01-01-1', 'scheduled', null],
        ['2026-09-01-2', 'withdrawn', null],
        ['2026-09-01-1', 'replaced', null],
        ['2026-06-01-1', 'current', '2026-12-31'],
        ['2026-01-01-2', 'past', '2026-05-31'],
        ['2026-01-01-1', 'replaced', null],
      ],
    )
  })

  it('attaches current and next salary, and totals active staff only', () => {
    const period = (id: string, from: string, to: string | null, paise: bigint) => ({
      employeeId: id,
      effectiveFrom: from,
      effectiveTo: to,
      monthlySalaryPaise: paise,
    })
    const rows = attachSalaries(
      [employee('1'), employee('2', { status: 'inactive' }), employee('3')],
      [
        period('1', '2026-01-01', '2026-12-31', 1_00n),
        period('1', '2027-01-01', null, 2_00n),
        period('2', '2026-01-01', null, 5_00n),
        period('3', '2027-02-01', null, 9_00n),
      ],
      TODAY,
    )
    assert.equal(rows[0].currentSalary?.monthlySalaryPaise, 1_00n)
    assert.equal(rows[0].nextSalary?.effectiveFrom, '2027-01-01')
    assert.equal(rows[2].currentSalary, null)
    assert.equal(totalCurrentSalary(rows), 1_00n)
  })

  it('keeps the salary at leaving when a later raise never applied', () => {
    const left = employee('1', { status: 'inactive', deactivatedOn: '2026-12-10' })
    const period = (from: string, to: string | null, paise: bigint) => ({
      employeeId: '1',
      effectiveFrom: from,
      effectiveTo: to,
      monthlySalaryPaise: paise,
    })
    const periods = [
      period('2026-01-01', '2026-12-14', 1_00n),
      period('2026-12-15', null, 2_00n),
    ]
    const [row] = attachSalaries([left], periods, TODAY)
    assert.equal(row.currentSalary?.monthlySalaryPaise, 1_00n)
    const history = buildCompensationHistory(
      [comp('2026-01-01', 1, 1_00n), comp('2026-12-15', 1, 2_00n)],
      salaryDateFor(left, TODAY),
    )
    assert.deepEqual(history.map((entry) => entry.state), ['scheduled', 'current'])
  })

  it('searches name, code, job title and phone within a status', () => {
    const list = [
      employee('1'),
      employee('2', { fullName: 'Ravi Kumar', status: 'inactive' }),
    ]
    assert.deepEqual(filterEmployees(list, 'asha cash', 'all').map((e) => e.id), ['1'])
    assert.deepEqual(filterEmployees(list, 'emp-2', 'all').map((e) => e.id), ['2'])
    assert.deepEqual(filterEmployees(list, 'ravi', 'active'), [])
  })
})

describe('staff service', () => {
  it('reads every page, even below the requested page size, for one business', async () => {
    const { client, filters } = fakeReadClient(
      {
        employees: Array.from({ length: 1201 }, (_, i) => employeeRow(String(i))),
        v_employee_compensation_effective: [
          {
            employee_id: '1200',
            effective_from: '2026-01-01',
            effective_to: null,
            monthly_salary: 15000.5,
          },
        ],
      },
      200,
    )
    const result = await fetchEmployees(client, BUSINESS, TODAY)
    assert.ok(result.ok)
    assert.equal(result.value.length, 1201)
    assert.equal(result.value[1200].currentSalary?.monthlySalaryPaise, 1_500_050n)
    assert.ok(filters.every(([, column, value]) => column === 'business_id' && value === BUSINESS))
  })

  it('shows nothing when a row belongs to another business or is malformed', async () => {
    for (const bad of [{ business_id: 'b-2' }, { status: 'paused' }, { joined_on: 'x' }]) {
      const { client } = fakeReadClient({
        employees: [employeeRow('1'), employeeRow('2', bad)],
        v_employee_compensation_effective: [],
      })
      assert.equal((await fetchEmployees(client, BUSINESS, TODAY)).ok, false)
    }
  })

  it('filters salary history by business and employee', async () => {
    const { client, filters } = fakeReadClient({ employee_compensation: [] })
    assert.deepEqual(await fetchCompensationHistory(client, BUSINESS, 'e-1'), {
      ok: true,
      value: [],
    })
    assert.deepEqual(filters[0], ['employee_compensation', 'business_id', BUSINESS])
    assert.deepEqual(filters[1], ['employee_compensation', 'employee_id', 'e-1'])
  })

  it('sends exact decimal text and the caller’s key', async () => {
    const { client, calls } = fakeRpcClient({ data: { employee_id: 'e-1' } })
    const form = validateNewEmployee(FORM)
    assert.ok(form.ok)
    const result = await createEmployee(client, {
      businessId: BUSINESS,
      idempotencyKey: 'key-1',
      employee: form.value,
    })
    assert.deepEqual(result, { ok: true, value: { employeeId: 'e-1' } })
    assert.equal(calls[0].args.p_monthly_salary, '125000.50')
    assert.equal(calls[0].args.p_idempotency_key, 'key-1')
  })

  it('sends updated_at unchanged, with its microseconds', async () => {
    const { client, calls } = fakeRpcClient({ data: { employee_id: '1' } })
    await updateEmployeeDetails(client, {
      employeeId: '1',
      expectedUpdatedAt: employee('1').updatedAt,
      details: { fullName: 'A', phone: null, designation: 'B' },
    })
    assert.equal(calls[0].args.p_expected_updated_at, '2026-12-01T10:00:00.123456+00:00')
  })

  it('never reports success without a matching confirmation', async () => {
    const change = {
      effectiveFrom: TODAY,
      monthlySalaryPaise: 100n,
      attendanceDeductionsEnabled: false,
      reason: null,
    }
    for (const data of [null, {}, { employee_id: 'other' }]) {
      const { client } = fakeRpcClient({ data })
      const result = await setEmployeeCompensation(client, {
        employeeId: 'e-1',
        idempotencyKey: 'k',
        change,
      })
      assert.equal(result.ok ? 'ok' : result.error.kind, 'unconfirmed')
    }
  })

  it('maps hints and codes to fixed messages without database text', () => {
    const kind = (error: unknown, status = 400, action: 'read' | 'write' = 'write') =>
      mapStaffError(error, status, action).kind
    assert.equal(kind({ code: '42501', hint: 'access_denied' }, 403), 'access_denied')
    assert.equal(kind({ code: '22023', hint: 'period_finalized' }), 'period_finalized')
    assert.equal(kind({ code: '22023', hint: 'state_conflict' }), 'state_conflict')
    assert.equal(kind({ code: '22023', hint: 'idempotency_key_conflict' }), 'already_submitted')
    assert.equal(kind({ code: '22023', hint: null }), 'validation')
    assert.equal(kind({ code: '55P03' }, 500), 'busy')
    assert.equal(kind({ code: 'PGRST202' }, 404), 'not_installed')
    assert.equal(kind({ code: 'PGRST205' }, 404, 'read'), 'not_installed')
    assert.equal(kind({ code: 'PGRST303' }, 401), 'session')
    assert.equal(kind({ code: '', message: 'TypeError' }, 0), 'unconfirmed')
    assert.equal(kind({ code: '', message: 'TypeError' }, 0, 'read'), 'unknown')
    const secret = mapStaffError({ code: 'XX000', message: 'secret' }, 500, 'write')
    assert.equal(secret.message.includes('secret'), false)
  })
})

describe('migration 006 contract (text checks only, nothing is executed)', () => {
  const sql = readFileSync(
    new URL('../../supabase/migrations/006_stage10_employee_functions.sql', import.meta.url),
    'utf8',
  )

  it('matches the argument names the service sends', async () => {
    const { client, calls } = fakeRpcClient({ data: { employee_id: '1' } })
    const form = validateNewEmployee(FORM)
    assert.ok(form.ok)
    await createEmployee(client, {
      businessId: BUSINESS,
      idempotencyKey: 'k',
      employee: form.value,
    })
    await updateEmployeeDetails(client, {
      employeeId: '1',
      expectedUpdatedAt: 'x',
      details: form.value,
    })
    const service = await import('../../src/services/staffService.ts')
    await service.deactivateEmployee(client, {
      employeeId: '1',
      deactivatedOn: TODAY,
      reason: null,
    })
    await service.setEmployeeCompensation(client, {
      employeeId: '1',
      idempotencyKey: 'k',
      change: { ...form.value, effectiveFrom: TODAY, reason: null },
    })
    await service.withdrawEmployeeCompensation(client, {
      employeeId: '1',
      idempotencyKey: 'k',
      effectiveFrom: TODAY,
      reason: null,
    })
    assert.equal(calls.length, 5)
    for (const { name, args } of calls) {
      const header = new RegExp(`CREATE FUNCTION public\\.${name}\\(([^;]*?)\\)\\nRETURNS`).exec(sql)
      assert.ok(header, name)
      const declared = [...header[1].matchAll(/^\s+(p_\w+) /gm)].map((m) => m[1])
      assert.deepEqual(Object.keys(args).sort(), declared.sort(), name)
    }
  })

  it('hardens every function and grants only the five public ones', () => {
    const count = (re: RegExp) => [...sql.matchAll(re)].length
    assert.equal(count(/^CREATE FUNCTION /gm), 6)
    assert.equal(count(/^SECURITY DEFINER$/gm), 6)
    assert.equal(count(/^SET search_path = ''$/gm), 6)
    assert.equal(count(/^REVOKE ALL ON FUNCTION /gm), 6)
    assert.equal(count(/^GRANT EXECUTE .* TO authenticated;$/gm), 5)
    assert.equal(/GRANT[^;]*_stage10_/.test(sql), false)
  })
})
