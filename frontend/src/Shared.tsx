import {Brand} from "./Brand"
import {IconExport} from "@arco-design/web-react/icon"
export function Art() {
  return (
    <svg className="access-art" viewBox="0 0 300 236" aria-hidden="true">
      <defs>
        <linearGradient id="rl-card" x2=".8" y2="1">
          <stop stopColor="#6facef" />
          <stop offset="1" stopColor="#2564f0" />
        </linearGradient>
      </defs>
      <circle cx="151" cy="122" r="107" fill="#cddfff" opacity=".5" />
      <circle
        cx="151"
        cy="122"
        r="91"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeDasharray="5 5"
      />
      <g transform="rotate(-12 137 124)">
        <rect
          x="64"
          y="40"
          width="142"
          height="165"
          rx="18"
          fill="url(#rl-card)"
        />
        <rect x="76" y="53" width="118" height="139" rx="11" fill="white" />
        <path
          d="M99 94H132M115 78V110"
          fill="none"
          stroke="#1aaea1"
          strokeWidth="12"
          strokeLinecap="round"
        />
        <path
          d="M99 136H166M99 154H148M99 172H126"
          stroke="#c9deff"
          strokeWidth="7"
          strokeLinecap="round"
        />
      </g>
      <rect
        x="156"
        y="86"
        width="97"
        height="99"
        rx="18"
        fill="#e7f8ff"
        stroke="#fff"
        strokeWidth="4"
      />
      <circle cx="204" cy="134" r="31" fill="#fff" />
      <path
        d="M204 111a23 23 0 1 0 23 23"
        fill="none"
        stroke="#1965ee"
        strokeWidth="8"
      />
      <path
        d="M210 111q13 3 17 17"
        stroke="#21baa5"
        strokeWidth="8"
        fill="none"
      />
      <circle cx="204" cy="134" r="8" fill="#1d63e9" />
      <path
        d="M228 41h20M238 31v20M36 153h16M44 145v16"
        stroke="#65a4ff"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function PatientTop({exit}:{exit:()=>void}){
 return (      <div className="pt-top">
        <Brand />
        <button onClick={exit}>
          <IconExport /> 退出登录
        </button>
      </div>
)
}
