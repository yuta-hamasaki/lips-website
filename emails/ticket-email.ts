type TicketEmailProps = {
  eventName: string
  eventDate: Date | null
  venue: string | null
  tickets: { customerName: string; ticketNumber: string; ticketUrl: string; qrImageSrc: string }[]
}

const escapeHtml = (value: string) => value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]!)

export function ticketEmailHtml(props: TicketEmailProps): string {
  const date = props.eventDate?.toLocaleDateString('en-CA', { dateStyle: 'long', timeZone: 'America/Vancouver' }) ?? 'Date to be announced'
  const ticketSections = props.tickets.map((ticket, index) => `<tr><td style="padding:24px 42px;border-top:1px solid #432035"><p style="color:#ff8fc7;font-size:12px">TICKET ${index + 1} OF ${props.tickets.length} · #${escapeHtml(ticket.ticketNumber)}</p><p>GUEST: ${escapeHtml(ticket.customerName)}</p><p style="text-align:center;padding:20px"><img src="${escapeHtml(ticket.qrImageSrc)}" width="220" height="220" alt="Ticket ${index + 1} QR code" style="background:#fff;padding:10px"></p><p style="text-align:center"><a href="${escapeHtml(ticket.ticketUrl)}" style="display:inline-block;background:#ff3292;color:#090609;text-decoration:none;padding:17px 30px;border-radius:30px;font-weight:bold">VIEW TICKET ${index + 1}</a></p><p style="font-size:12px;color:#aaa;word-break:break-all">If the QR image does not load, open your ticket:<br><a href="${escapeHtml(ticket.ticketUrl)}" style="color:#ff8fc7">${escapeHtml(ticket.ticketUrl)}</a></p></td></tr>`).join('')
  return `<!doctype html><html><body style="margin:0;background:#050305;color:#fff;font-family:Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:32px 12px"><table role="presentation" width="100%" style="max-width:600px;border:1px solid #432035;background:#090609"><tr><td style="padding:42px"><div style="color:#ff3292;font-size:42px;font-style:italic">LIPS.</div><p style="color:#ff8fc7;font-size:11px;letter-spacing:3px">YOUR LIPS ${props.tickets.length === 1 ? 'TICKET IS' : 'TICKETS ARE'} READY</p><h1 style="font-size:30px;font-weight:normal">${escapeHtml(props.eventName)}</h1><p>${props.tickets.length} ticket${props.tickets.length === 1 ? ' is' : 's are'} ready. Save each ticket and present its QR code at the door.</p><p style="line-height:1.8;color:#ddd">${escapeHtml(date)}<br>${escapeHtml(props.venue ?? 'Venue to be announced')}</p></td></tr>${ticketSections}</table></td></tr></table></body></html>`
}
