/** A highway marker as drivers know it from the road: Interstate or US route. */
export function Shield({ name }: { name: string }) {
  const [kind, number] = name.split('-')
  const interstate = kind === 'I'
  return (
    <svg className="shield" viewBox="0 0 40 40" role="img" aria-label={name}>
      {interstate ? (
        <>
          <path
            d="M20 2c4 3 9 3 13 1 5 8 6 17 1 25-3 5-8 8-14 10-6-2-11-5-14-10C1 20 2 11 7 3c4 2 9 2 13-1z"
            fill="#1f4e9e"
            stroke="#fff"
            strokeWidth="2"
          />
          <path d="M7.300 4.200c4 1.600 8.700 1.400 12.700-1 4 2.400 8.700 2.600 12.700 1 1.200 2 2.200 4.200 2.800 6.300h-31c.6-2.100 1.600-4.300 2.800-6.300z" fill="#b9323a" />
        </>
      ) : (
        <path
          d="M9 3c3 2 7 2 11 0 4 2 8 2 11 0l6 7c-3 5 2 10 0 17-2 6-10 6-17 11C13 33 5 33 3 27c-2-7 3-12 0-17z"
          fill="#fff"
          stroke="#111c1f"
          strokeWidth="2"
        />
      )}
      <text x="20" y={interstate ? 27 : 26} fill={interstate ? '#fff' : '#111c1f'}>
        {number}
      </text>
    </svg>
  )
}
