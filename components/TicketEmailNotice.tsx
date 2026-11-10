import { MailCheck } from 'lucide-react'

export default function TicketEmailNotice() {
  return <aside className="ticket-email-notice" aria-label="Entry without a ticket email">
    <MailCheck size={24} aria-hidden="true" />
    <div>
      <strong>No ticket email? You can still check in.</strong>
      <p>After purchasing, just give us the <b>name or email address used for your booking</b> at the door. We’ll look up your booking — no worries.</p>
    </div>
  </aside>
}
