/** Adding people to a booking and removing them, for hosts and guests. */
export default {
  "attendees.keep": "Go back",
  "attendees.add.open": "Add someone",
  "attendees.add.title": "Add someone to this meeting",
  "attendees.add.hostDescription":
    "They receive an invitation with their own link to view the meeting or leave it.",
  "attendees.add.guestDescription":
    "They receive an invitation from {host}. Their link lets them view the meeting or leave it, not move or cancel it.",
  "attendees.add.name": "Name",
  "attendees.add.email": "Email",
  "attendees.add.emailHint": "The invitation goes to this address.",
  "attendees.add.confirm": "Add and invite",
  "attendees.add.busy": "Adding",
  "attendees.add.done": "{name} was invited",
  "attendees.add.series": "Also add them to the later meetings in this series",
  "attendees.add.limit": "You can add up to {count} people to one meeting.",
  "attendees.remove.open": "Remove {name}",
  "attendees.remove.title": "Remove {name}?",
  "attendees.remove.description":
    "They receive an email and the meeting leaves their calendar. The meeting goes ahead for everyone else.",
  "attendees.remove.confirm": "Remove",
  "attendees.remove.done": "{name} was removed",
  "attendees.remove.series": "Also remove them from the later meetings in this series",
  "attendees.leave.open": "Leave meeting",
  "attendees.leave.title": "Leave this meeting?",
  "attendees.leave.description":
    "The meeting goes ahead for everyone else, and the host is told that you left.",
  "attendees.leave.confirm": "Leave meeting",
  "attendees.leave.done": "You left the meeting",
  "attendees.leave.series": "Also leave the later meetings in this series",
  "attendees.addedBy.host": "Added by the host",
  "attendees.addedBy.guest": "Added by the guest",
  "attendees.added": "Added",
  "attendees.invitedBy": "{name} added you to this meeting. We emailed the details to {email}.",
  "attendees.invitedTitle": "You are invited",
  "attendees.invitedNote":
    "Only the person who booked can move or cancel this meeting. You can leave it at any time before it starts.",
} as const;
