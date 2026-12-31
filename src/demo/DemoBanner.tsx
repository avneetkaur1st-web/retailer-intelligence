import { exitDemo } from './exitDemo.ts'

export function DemoBanner() {
  return (
    <div
      role="region"
      aria-label="Demo account"
      className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-gutter-sm rounded-full bg-chocolate text-cream shadow-lg pl-gutter-md pr-1 py-1 whitespace-nowrap max-w-[calc(100vw-1rem)]"
    >
      <span className="font-label text-label-md font-bold">DEMO ACCOUNT</span>
      <span className="hidden sm:inline font-body text-body-sm">Sample data, read-only</span>
      <button
        type="button"
        onClick={() => void exitDemo()}
        className="min-h-9 rounded-full bg-cream text-chocolate px-gutter-md font-label text-label-md font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-golden"
      >
        Exit Demo
      </button>
    </div>
  )
}
