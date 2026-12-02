import React from 'react'

const paths = {
  desk:'M3 3h18v18H3z M8 3v18 M11 8h6 M11 12h6',
  policy:'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5z M8.5 12l2.3 2.3 4.7-5',
  search:'M15 15l6 6 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  doc:'M5 2h9l5 5v15H5z M14 2v6h5 M8 12h8 M8 16h6',
  down:'m6 9 6 6 6-6',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  back:'M20 12H4l6-6m-6 6 6 6',
  check:'m4 12 5 5L20 6',
  alert:'m12 3 10 18H2z M12 9v5m0 2v1',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2',
  layers:'m12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5',
  copy:'M8 8h12v13H8z M4 17H3V3h13v1',
  close:'m5 5 14 14 M19 5 5 19',
  link:'M9 15l6-6 M8 9l3-3a4 4 0 0 1 6 6l-2 2 M16 15l-3 3a4 4 0 0 1-6-6l2-2',
  wallet:'M3 6h17v14H3z M3 6l14-4v4 M16 12h5v4h-5z',
  scan:'M3 8V3h5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M6 12h12',
  filecheck:'M4 2h10l5 5v5 M14 2v6h5 M4 2v19h7 M13 18l3 3 6-7',
  refresh:'M21 12a9 9 0 1 1-2.64-6.36 M21 3v6h-6',
  sort:'M3 7h11 M3 12h7 M3 17h4 M17 6v12 m-3-3 3 3 3-3',
  help:'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4 M12 17.5v.5',
  terminal:'M4 6l6 6-6 6 M12 18h8',
  pulse:'M3 12h4l2.5-6 4 12 2.5-6H21',
} as const

export type IconName = keyof typeof paths

export function Icon({name,size=16,className}:{name:IconName;size?:number;className?:string}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]}/>
    </svg>
  )
}

export function Mark() {
  return <span className="brand-mark" aria-hidden="true"><i/><i/><i/></span>
}
