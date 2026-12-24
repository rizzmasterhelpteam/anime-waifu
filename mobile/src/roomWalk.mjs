// Allocate time in proportion to travel so a walk from an edge never stalls
// against the room boundary. Each turnaround eases to zero velocity.
export function roomWalk(origin, min, max, reach, seconds) {
  const left = Math.max(min, origin - reach);
  const right = Math.min(max, origin + reach);
  const range = right - left;
  if (range < 1) return null;
  const first = origin - left;
  const total = 2 * range;
  return progress => {
    if (progress >= 1) return { x:origin, speed:0 };
    const distance = Math.max(0, progress) * total;
    const [start, end, travelled] = distance < first
      ? [origin, left, distance]
      : distance < first + range || origin === right
        ? [left, right, distance - first]
        : [right, origin, distance - first - range];
    const angle = Math.PI * travelled / Math.abs(end-start);
    return { x:start + (end-start)*(1-Math.cos(angle))/2,
      speed: Math.sin(angle)*Math.PI*range/seconds };
  };
}
