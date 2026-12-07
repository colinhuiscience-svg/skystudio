import { useEffect, useState } from "react";

export default function LoadingScreen({ onComplete }: { onComplete: () => void }) {
  const [finishing, setFinishing] = useState(false);
  useEffect(() => {
    const finishTimer = window.setTimeout(() => setFinishing(true), 1550);
    const completeTimer = window.setTimeout(onComplete, 2050);
    return () => { window.clearTimeout(finishTimer); window.clearTimeout(completeTimer); };
  }, [onComplete]);
  return <main className={`sky-loading-screen utility-loading ${finishing ? "is-finishing" : ""}`} aria-label="Loading SKY Studio" aria-busy="true">
    <div className="sky-loading-atmosphere" aria-hidden="true" />
    <div className="sky-loading-stage" aria-hidden="true">
      <img className="sky-loading-logo" src={`${import.meta.env.BASE_URL}sky-butler-logo.png`} alt="" />
    </div>
    <div className="sky-loading-status"><span className="sky-loading-shimmer" />Initializing studio</div>
  </main>;
}
