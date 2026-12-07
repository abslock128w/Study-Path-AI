import { useEffect } from 'react'
import type { RefObject } from 'react'
import gsap from 'gsap'

export function usePathDraw(pathRef: RefObject<SVGPathElement | null>, trigger: boolean): void {
  useEffect(() => {
    const path = pathRef.current
    if (!path || !trigger || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const length = path.getTotalLength()
    gsap.set(path, { strokeDasharray: length, strokeDashoffset: length })
    const tween = gsap.to(path, { strokeDashoffset: 0, duration: 1.4, ease: 'power2.inOut' })
    return () => { tween.kill() }
  }, [trigger, pathRef])
}
