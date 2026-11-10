'use client'

import { useEffect, useRef } from 'react'
import { CheckCircle2, Download, QrCode } from 'lucide-react'

export default function TicketSaveReminder({ ticketCount }: { ticketCount: number }) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return <dialog ref={dialogRef} className="ticket-reminder" aria-labelledby="ticket-reminder-title" aria-describedby="ticket-reminder-message">
    <CheckCircle2 className="ticket-reminder-icon" size={40} aria-hidden="true" />
    <p className="micro">PAYMENT RECEIVED</p>
    <h2 id="ticket-reminder-title">Your {ticketCount === 1 ? 'ticket is' : 'tickets are'} ready!</h2>
    <p id="ticket-reminder-message">Save {ticketCount === 1 ? 'your ticket' : 'each ticket'} now and show it when you arrive.</p>
    <ol className="ticket-reminder-steps">
      <li><Download size={22} aria-hidden="true" /><div><strong>1. Save your {ticketCount === 1 ? 'ticket' : 'tickets'}</strong><span>Use the SAVE TICKET button below {ticketCount === 1 ? 'your ticket' : 'each ticket'}.</span></div></li>
      <li><QrCode size={22} aria-hidden="true" /><div><strong>2. Show it at the door</strong><span>Have your saved QR code ready on the day of the event.</span></div></li>
    </ol>
    <form method="dialog"><button className="ticket-button" type="submit">VIEW & SAVE {ticketCount === 1 ? 'TICKET' : 'TICKETS'}</button></form>
  </dialog>
}
