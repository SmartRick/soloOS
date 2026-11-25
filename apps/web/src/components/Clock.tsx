import { useEffect, useState } from "react";

const clockFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dateFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", weekday: "short" });

export function Clock() {
  const [now, setNow] = useState(() => new Date());
  const date = dateFormat.format(now).replace(/(周|星期)/, " $1");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <time className="workspace-clock" dateTime={now.toISOString()} aria-label={`${date} ${clockFormat.format(now)}`}>
    <small>{date}</small><span>{clockFormat.format(now)}</span>
  </time>;
}
