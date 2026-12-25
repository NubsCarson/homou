const KEYS = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'], ['*', ''], ['0', '+'], ['#', '']]
export function Keypad({ onPress }: { onPress: (digit: string) => void }) {
  return (
    <div role="group" aria-label="Keypad" className="grid grid-cols-3 gap-1.5">
      {KEYS.map(([digit, letters]) => (
        <button key={digit} type="button" aria-label={digit} onClick={() => onPress(digit)} className="flex h-11 flex-col items-center justify-center rounded-md bg-muted outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-border">
          <span className="text-base leading-none font-medium">{digit}</span>
          {letters && <span className="mt-1 text-[10px] leading-none text-muted-foreground">{letters}</span>}
        </button>
      ))}
    </div>
  )
}
