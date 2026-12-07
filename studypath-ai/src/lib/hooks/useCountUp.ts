import { useEffect, useState } from 'react'

export function useCountUp(target: number, duration = 900): number {
  const [value, setValue] = useState(0)
  useEffect(() => {
    let frame = 0
    let started: number | null = null
    const tick = (time: number) => {
      if (started === null) started = time
      const progress = Math.min((time - started) / duration, 1)
      setValue(Math.round(target * progress * 10) / 10)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])
  return value
}
