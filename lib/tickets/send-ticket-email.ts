import 'server-only'
import { ticketEmailHtml } from '@/emails/ticket-email'
import { appUrl } from '@/lib/env'
import { prisma } from '@/lib/prisma'
import { getResend } from '@/lib/resend'
import { generateQrBuffer } from '@/lib/tickets/generate-qr'

export async function sendTicketEmailOnce(orderId: string): Promise<void> {
  const claimedAt = new Date()
  const staleBefore = new Date(claimedAt.getTime() - 10 * 60 * 1000)
  const claimed = await prisma.order.updateMany({
    where: { id: orderId, paymentStatus: 'PAID', OR: [
      { ticketEmailStatus: { in: ['PENDING', 'FAILED'] } },
      { ticketEmailStatus: 'SENDING', ticketEmailClaimedAt: { lt: staleBefore } },
      { ticketEmailStatus: 'SENDING', ticketEmailClaimedAt: null, updatedAt: { lt: staleBefore } },
    ] },
    data: { ticketEmailStatus: 'SENDING', ticketEmailClaimedAt: claimedAt },
  })
  if (claimed.count === 0) return

  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { customer: true, event: true, tickets: { orderBy: { id: 'asc' } } } })
    if (!order || order.tickets.length === 0) throw new Error('Ticket email data is missing')
    if (order.paymentStatus !== 'PAID' || order.tickets.some(ticket => ticket.status === 'CANCELLED')) {
      await prisma.order.updateMany({ where: { id: orderId, ticketEmailStatus: 'SENDING', ticketEmailClaimedAt: claimedAt }, data: { ticketEmailStatus: 'FAILED', ticketEmailClaimedAt: null } })
      return
    }
    const baseUrl = appUrl()
    const tickets = await Promise.all(order.tickets.map(async (ticket) => ({
      customerName: ticket.holderName,
      ticketNumber: ticket.id.slice(-8).toUpperCase(),
      ticketUrl: `${baseUrl}/ticket/${ticket.accessToken}`,
      qrImageSrc: `cid:lips-ticket-qr-${ticket.id}`,
      attachment: {
        filename: `lips-ticket-${ticket.id}.png`,
        content: await generateQrBuffer(ticket.qrToken),
        contentId: `lips-ticket-qr-${ticket.id}`,
      },
    })))
    const response = await getResend().emails.send({
      from: process.env.RESEND_FROM_EMAIL ?? 'LIPS Tickets <onboarding@resend.dev>',
      to: order.customer.email,
      subject: order.tickets.length === 1 ? 'Your LIPS Ticket is Ready' : `Your ${order.tickets.length} LIPS Tickets are Ready`,
      html: ticketEmailHtml({ eventName: order.event.title, eventDate: order.event.eventDate, venue: order.event.venue, tickets }),
      attachments: tickets.map(ticket => ticket.attachment),
    }, { idempotencyKey: `ticket-email/${order.id}` })
    if (response.error) throw new Error(response.error.message)
    await prisma.order.updateMany({ where: { id: order.id, ticketEmailStatus: 'SENDING', ticketEmailClaimedAt: claimedAt }, data: { ticketEmailStatus: 'SENT', ticketEmailSentAt: new Date(), ticketEmailClaimedAt: null } })
    console.info('Ticket email sent', { orderId: order.id, ticketCount: order.tickets.length, emailResultId: response.data?.id })
  } catch (error) {
    await prisma.order.updateMany({ where: { id: orderId, ticketEmailStatus: 'SENDING', ticketEmailClaimedAt: claimedAt }, data: { ticketEmailStatus: 'FAILED', ticketEmailClaimedAt: null } })
    throw error
  }
}
