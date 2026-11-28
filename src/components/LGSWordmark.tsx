export function LGSMark({ size = 24, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={className}>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="currentColor"/>
      <path d="M9 9 V21 H15" stroke="white" strokeWidth="2.2" strokeLinecap="round" fill="none"/>
      <path d="M22 11 a4 4 0 1 0 0 8 h-3" stroke="white" strokeWidth="2.2" strokeLinecap="round" fill="none"/>
      <circle cx="24" cy="22.5" r="1.6" fill="#D9B36A"/>
    </svg>
  )
}

export function LGSWordmark({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      <LGSMark size={22} className="text-foreground" />
      <span className="font-semibold text-[14px] tracking-tight leading-none">
        Let's Get Serious
      </span>
    </div>
  )
}
