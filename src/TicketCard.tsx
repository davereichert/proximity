interface TicketCardProps {
  name: string;
  date: string;
  problem: string;
}

export function TicketCard({ name, date, problem }: TicketCardProps) {
  return (
    <div className="ticket-card">
      <div className="ticket-card__header">
        <span className="ticket-card__name">{name}</span>
        <span className="ticket-card__date">{date}</span>
      </div>
      <p className="ticket-card__problem">{problem}</p>
    </div>
  );
}
