import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { INVESTOR_NAV_ITEMS, RETAILER_NAV_ITEMS, RETAILER_SHELL_CONFIG } from '../../src/data/navigation.ts'
import type { AppNavEntry } from '../../src/types/navigation.ts'
import { isPathInSection } from '../../src/utils/navigationState.ts'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const pages = (entries: readonly AppNavEntry[]) =>
  entries.flatMap((entry) => ('children' in entry ? [...entry.children] : [entry]))

describe('retailer and investor menus', () => {
  it('show one Staff item that opens the five staff pages', () => {
    const groups = RETAILER_NAV_ITEMS.filter((entry) => 'children' in entry)
    assert.equal(groups.length, 1)
    assert.equal(RETAILER_NAV_ITEMS.length, 11)
    const [staff] = groups
    assert.equal(staff.label, 'Staff')
    assert.equal(staff.basePath, '/staff')
    assert.deepEqual(
      staff.children.map((item) => [item.label, item.to]),
      [
        ['People', '/staff'],
        ['Attendance', '/staff/attendance'],
        ['Payroll', '/staff/payroll'],
        ['Expenses', '/staff/expenses'],
        ['Staff Reports', '/staff/reports'],
      ],
    )
  })

  it('still reach every page they did before, once each', () => {
    assert.deepEqual(pages(RETAILER_NAV_ITEMS).map((item) => item.to), [
      '/dashboard', '/pos', '/sales', '/copilot', '/inventory', '/production',
      '/staff', '/staff/attendance', '/staff/payroll', '/staff/expenses', '/staff/reports',
      '/operating-expenses',
      '/market/competitors', '/schemes', '/approvals',
    ])
    assert.deepEqual(pages(INVESTOR_NAV_ITEMS).map((item) => item.to), ['/marketplace', '/marketplace/interests'])
    const app = read('src/App.tsx')
    for (const item of [...pages(RETAILER_NAV_ITEMS), ...pages(INVESTOR_NAV_ITEMS)]) {
      assert.ok(app.includes(`path="${item.to}"`), item.to)
      assert.equal(item.end, true, item.to)
    }
  })

  it('have no icons beside the labels', () => {
    for (const item of [...RETAILER_NAV_ITEMS, ...pages(RETAILER_NAV_ITEMS), ...INVESTOR_NAV_ITEMS]) {
      assert.equal('icon' in item, false, item.label)
    }
  })

  it('open the Staff list only on staff pages', () => {
    for (const path of ['/staff', '/staff/', '/staff/payroll']) assert.equal(isPathInSection(path, '/staff'), true, path)
    for (const path of ['/', '/dashboard', '/staffing', '/schemes']) assert.equal(isPathInSection(path, '/staff'), false, path)
  })

  it('keeps Market Intelligence active across buyers, competitors, and insights routes', async () => {
    const { SidebarContent } = await import('../../src/components/layout/SidebarContent.tsx')
    for (const path of ['/market/buyers', '/market/competitors', '/market/insights']) {
      assert.equal(isPathInSection(path, '/market'), true, path)
      const html = renderToStaticMarkup(
        h(
          MemoryRouter,
          { initialEntries: [path] },
          h(SidebarContent, {
            config: RETAILER_SHELL_CONFIG,
            account: { businessName: 'Test Store', roleLabel: 'Retailer', userInitials: 'TS', userName: 'Test' },
            onSignOut: () => {},
          }),
        ),
      )
      assert.match(html, /class="[^"]*bg-apricot[^"]*"[^>]*>Market Intelligence<\/a>/, path)
    }
    assert.equal(isPathInSection('/marketplace', '/market'), false)
  })
})

describe('Daylight theme', () => {
  const css = read('src/index.css')
  it('defines the approved palette and no longer uses the green board', () => {
    for (const [name, hex] of [
      ['peach', '#FFE3D1'], ['cream', '#FFF4EC'], ['chocolate', '#3A1A16'], ['apricot', '#F9B98A'],
      ['orange', '#EE9557'], ['golden', '#FFC95C'], ['pink', '#E2A5A2'], ['burnt-orange', '#8C4322'],
    ]) assert.ok(css.includes(`--color-${name}: ${hex};`), name)
    assert.doesNotMatch(css, /#0E3B32|#092B25|#174E43/i)
  })

  it('keeps pink as an accent and never as the success colour', () => {
    const token = (name: string) => css.match(new RegExp(`--color-${name}: (#[0-9A-F]{6});`))?.[1]
    assert.equal(token('pink'), '#E2A5A2')
    assert.equal(token('success'), '#35622F')
    assert.equal(token('success-container'), '#D3E3BF')
  })

  it('loads every font from the project itself', () => {
    const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1])
    for (const required of [
      '/fonts/bricolage-grotesque-latin.woff2',
      '/fonts/manrope-latin.woff2',
      '/fonts/anek-devanagari.woff2',
      '/fonts/red-hat-mono-latin.woff2',
    ]) {
      assert.ok(urls.includes(required), required)
    }
    for (const url of urls) {
      assert.ok(url.startsWith('/fonts/'), url)
      assert.ok(readFileSync(new URL(`../../public${url}`, import.meta.url)).length > 0, url)
    }
  })
})
