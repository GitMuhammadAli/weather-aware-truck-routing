/** A semi truck seen from the side, driving right. */
export function TruckSide() {
  return (
    <svg className="truck-side" viewBox="0 0 64 28" aria-hidden="true">
      <path d="M1 2h40v19H1z" fill="#fff" />
      <path d="M43 7h9l8 7v7H43z" fill="#fff" />
      <path d="M51 9.500h1.500l5 4.500H51z" fill="#16243a" />
      <g fill="#0c1626" stroke="#fff" strokeWidth="1.500">
        <circle cx="9" cy="23" r="3.500" />
        <circle cx="17" cy="23" r="3.500" />
        <circle cx="36" cy="23" r="3.500" />
        <circle cx="54" cy="23" r="3.500" />
      </g>
    </svg>
  )
}
