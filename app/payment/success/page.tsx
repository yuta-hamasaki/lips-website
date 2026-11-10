import TicketActions from '@/components/TicketActions'
import TicketCard from '@/components/TicketCard'
import TicketSaveReminder from '@/components/TicketSaveReminder'
import { getTicketByAccessToken } from '@/lib/tickets/get-ticket'
import { prisma } from '@/lib/prisma'
import { getStripe } from '@/lib/stripe'
import { issueTicketForSession } from '@/lib/tickets/create-ticket'
import { sendTicketEmailOnce } from '@/lib/tickets/send-ticket-email'

export const dynamic = 'force-dynamic'

export default async function SuccessPage({ searchParams: routeInput }: { searchParams: Promise<{ session_id?: string }> }) {
  const searchParams = await routeInput
  const sessionId = searchParams.session_id
  let order = sessionId ? await prisma.order.findUnique({ where: { stripeSessionId: sessionId }, include: { tickets: { orderBy: { id: 'asc' } } } }) : null

  if (!order && sessionId) {
    try {
      const session = await getStripe().checkout.sessions.retrieve(sessionId, { expand: ['line_items.data.price'] })
      order = await issueTicketForSession(session)
    } catch (error) {
      console.error('Unable to issue ticket on success page', { sessionId, message: error instanceof Error ? error.message : 'Unknown error' })
    }
  }

  if (order) {
    try { await sendTicketEmailOnce(order.id) }
    catch (error) {
      console.error('Unable to send ticket email on success page', { orderId: order.id, message: error instanceof Error ? error.message : 'Unknown error' })
    }
  }

  const tickets = (await Promise.all((order?.tickets ?? []).map(ticket => getTicketByAccessToken(ticket.accessToken))))
    .filter((ticket): ticket is NonNullable<typeof ticket> => ticket !== null)
  const hasTickets = tickets.length > 0

  return <main className="center-page ticket-page">
    {hasTickets && <TicketSaveReminder ticketCount={tickets.length} />}
    <section className="payment-heading" aria-labelledby="payment-title">
      <p className="micro">{hasTickets ? 'PAYMENT RECEIVED' : 'TICKET STATUS'}</p>
      <h1 id="payment-title">{hasTickets ? "You're on the list." : 'Checking your ticket.'}</h1>
      <p>{hasTickets ? `${tickets.length} ticket${tickets.length === 1 ? ' is' : 's are'} ready. Save each ticket and present its QR code at the door.` : 'Your ticket is not available yet. If payment is complete, check your email or refresh this page in a moment.'}</p>
    </section>
    {hasTickets ? tickets.map((ticket, index) => <section className="ticket-container" key={ticket.id} aria-label={`Ticket ${index + 1} of ${tickets.length}`}><p className="micro">TICKET {index + 1} OF {tickets.length}</p><TicketCard ticket={ticket} /></section>) : <TicketActions />}
  </main>
}
