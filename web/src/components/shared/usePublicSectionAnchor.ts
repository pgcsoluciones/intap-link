import { useEffect } from 'react'

/** Shared public BK/RS anchor positioning. */
export function usePublicSectionAnchor(
  anchor: string,
  ready = true
) {
  useEffect(() => {
    if (!ready) return

    let frame = 0
    let timer = 0
    let cancelled = false
    let observer: ResizeObserver | undefined

    const stop = () => {
      cancelled = true
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      observer?.disconnect()
    }

    const position = () => {
      if (cancelled || location.hash !== '#' + anchor) return

      const node = document.getElementById(anchor)
      if (!node || !node.getClientRects().length) return

      const rect = node.getBoundingClientRect()
      const viewport = window.visualViewport
      const height = viewport?.height || window.innerHeight
      const offset = viewport?.offsetTop || 0
      const top = 96
      const bottom = 24
      const available = Math.max(0, height - top - bottom)

      const desired = offset + top +
        Math.max(0, (available - rect.height) / 2)

      window.scrollBy({
        top: rect.top - desired,
        left: 0,
        behavior: 'instant' as ScrollBehavior
      })
    }

    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(position)
    }

    const start = () => {
      stop()
      if (location.hash !== '#' + anchor) return
      cancelled = false

      schedule()

      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(schedule)
        observer.observe(document.body)
      }

      timer = window.setTimeout(() => {
        observer?.disconnect()
        schedule()
      }, 2500)
    }

    const events = ['touchstart', 'wheel', 'pointerdown', 'keydown']

    events.forEach(event =>
      window.addEventListener(event, stop, { passive: true })
    )

    window.addEventListener('hashchange', start)
    start()

    return () => {
      stop()
      window.removeEventListener('hashchange', start)
      events.forEach(event =>
        window.removeEventListener(event, stop)
      )
    }
  }, [anchor, ready])
}
