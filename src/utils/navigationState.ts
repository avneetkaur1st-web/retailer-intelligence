/** True when the address is the section's own page or a page beneath it. */
export function isPathInSection(pathname: string, basePath: string): boolean {
  return pathname === basePath || pathname.startsWith(`${basePath}/`)
}
