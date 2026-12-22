import { useId } from 'react'

/** Isometric terminal stack, decorative only. */
export function WorkbenchArt(): React.JSX.Element {
  const id = useId()
  return (
    <svg aria-hidden="true" className="workbench-art" viewBox="0 0 440 180" fill="none">
      <defs>
        <linearGradient id={id + "deck"} x2="1" y2="1">
          <stop stopColor="#89adff" /><stop offset=".65" stopColor="#5968fb" /><stop offset="1" stopColor="#7850ec" />
        </linearGradient>
        <linearGradient id={id + "edge"}>
          <stop stopColor="#798bfe" /><stop offset=".49" stopColor="#4c55dc" /><stop offset=".51" stopColor="#343dc4" /><stop offset="1" stopColor="#6262ef" />
        </linearGradient>
        <pattern id={id + "circuit"} width="36" height="18" patternUnits="userSpaceOnUse">
          <path d="M0 0 36 18M0 18 36 0" stroke="currentColor" strokeWidth=".5" opacity=".22" />
          <circle cx="18" cy="9" r="1.2" fill="currentColor" opacity=".48" />
        </pattern>
        <path id={id + "plate"} d="M-76 4Q-84 0 -76 -4L-8 -38Q0 -42 8 -38L76 -4Q84 0 76 4L8 38Q0 42 -8 38Z" />
      </defs>
      <path fill={"url(#" + id + "circuit)"} d="M0 0H440V180H0z" />
      <g stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M18 99 90 63H126L216 108M36 162 126 117H162L216 90M234 99 360 36H396L440 14M270 99 360 144H396L440 166" />
        <path d="M90 9 216 72M252 108 378 45M144 180 270 117M324 90 378 117H440" strokeDasharray="3 4" />
      </g>
      {[[90,63],[126,117],[360,36],[360,144],[378,117],[162,45]].map(([x,y]) =>
        <circle key={x + '-' + y} cx={x} cy={y} r="4" fill="currentColor" stroke="#fff" strokeWidth="2" />
      )}
      <g transform="translate(240 65)">
        <use href={"#" + id + "plate"} y="63" fill="#414bdb" opacity=".15" />
        {[46,23,0].map(y => (
          <g key={y} transform={'translate(0 ' + y + ')'}>
            <path d="M-80 0V12Q-80 15 -76 17L-8 51Q0 55 8 51L76 17Q80 15 80 12V0Z" fill={y ? '#a5b4fa' : 'url(#' + id + 'edge)'} />
            <use href={"#" + id + "plate"} fill={y ? '#e8efff' : 'url(#' + id + 'deck)'} stroke="#fff" strokeWidth="1.6" />
            <path d="M14 42 34 32" stroke={y ? '#fff' : '#77fff0'} strokeWidth="3" strokeLinecap="round" />
            {[0,7,14].map(x => <circle key={x} cx={-64+x} cy={16+x/2} r="1.8" fill="#fff" />)}
          </g>
        ))}
        <path d="M-23 -12 0 0 -23 12M4 13H26" stroke="white" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" transform="skewY(-12)" />
      </g>
    </svg>
  )
}
