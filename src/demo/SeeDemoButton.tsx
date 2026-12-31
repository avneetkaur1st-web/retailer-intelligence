import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { DEMO_BUSY_MESSAGE, DEMO_FAILED_MESSAGE } from './enterDemo.ts'

export interface SeeDemoButtonProps {
  className: string
  errorClassName?: string
}

export function SeeDemoButton({ className, errorClassName = '' }: SeeDemoButtonProps) {
  const [isOpening, setIsOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const opening = useRef(false)

  const open = async () => {
    if (opening.current) return
    opening.current = true
    setIsOpening(true)
    setError(null)
    try {
      // Loaded on demand, so the public pages do not set up Supabase until asked.
      const { startDemo } = await import('./demoActions.ts')
      await startDemo()
      // The browser is now loading the dashboard; stay in the loading state.
    } catch (reason) {
      const isBusy = reason instanceof Error && reason.message === DEMO_BUSY_MESSAGE
      setError(isBusy ? DEMO_BUSY_MESSAGE : DEMO_FAILED_MESSAGE)
      setIsOpening(false)
      opening.current = false
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => void open()}
        disabled={isOpening}
        aria-busy={isOpening || undefined}
      >
        {isOpening ? 'Opening demo…' : 'See the demo'}
      </button>
      {error ? (
        <p role="alert" className={`basis-full font-body text-body-md ${errorClassName}`}>
          {error}{' '}
          <Link to="/auth?mode=login" className="underline underline-offset-4">
            Log in instead
          </Link>
        </p>
      ) : null}
    </>
  )
}
