// When an incident happened, as the agency reads it: the day and the hh:mm on the agency's clock, the same on every device.
import { DateText } from '@voyage/ui';

export function IncidentMoment({ day, time }: { day: string; time: string }) {
  return (
    <span className="quality-moment">
      <DateText value={day} /> · <span dir="ltr">{time}</span>
    </span>
  );
}
