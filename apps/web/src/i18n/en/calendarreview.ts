export default {
  "review.title": "Calendar review",
  "review.lead":
    "Marscal reads your connected calendars while this page is open and compares them here. It keeps none of the events.",
  "review.open": "Review calendars",
  "review.again": "Check again",
  "review.reading": "Reading calendar {done} of {total}",
  "review.empty.title": "No calendars to review",
  "review.empty.body": "Connect an account first, then come back here.",
  "review.empty.action": "Open calendars",

  "review.broken.title_one": "{count} account is not working",
  "review.broken.title_other": "{count} accounts are not working",
  "review.broken.body": "Reconnect it to review its calendars: {accounts}.",
  "review.unreadable.title_one": "{count} calendar could not be read",
  "review.unreadable.title_other": "{count} calendars could not be read",

  "review.findings": "Worth a look",
  "review.fine.title": "Your calendars are in order",
  "review.fine.body": "Marscal compared {count} calendars and found nothing to change.",
  "review.dismiss": "Hide",
  "review.dismissed_one": "{count} hidden suggestion",
  "review.dismissed_other": "{count} hidden suggestions",
  "review.dismissed.show": "Show again",

  "review.different_times.title": "“{title}” has different times",
  "review.different_times.untitled": "One event has different times",
  "review.different_times.body":
    "The copies of this event disagree. Marscal cannot tell which one is right, so check it where it was created.",
  "review.not_blocking.title": "{calendar} does not block bookings",
  "review.not_blocking.body_one":
    "It has {count} event in the next three months that no other calendar blocks. Guests can book over it.",
  "review.not_blocking.body_other":
    "It has {count} events in the next three months that no other calendar blocks. Guests can book over them.",
  "review.same_calendar.title": "{calendar} is connected more than once",
  "review.same_calendar.body":
    "These calendars have the same events. Keep {calendar} and ignore the others: your availability stays the same.",
  "review.shared_blocks.title_one": "A calendar of someone else blocks your bookings",
  "review.shared_blocks.title_other": "{count} calendars of other people block your bookings",
  "review.shared_blocks.body":
    "When they are busy, guests cannot book you. Keep the ones that hold your own time too.",
  "review.reference_blocks.title": "Whole days are closed by holidays or birthdays",
  "review.reference_blocks.body":
    "Guests cannot book you on the days in these calendars. Keep the ones for days when you do not work.",
  "review.unused.title_one": "{count} calendar has had no events for a year",
  "review.unused.title_other": "{count} calendars have had no events for a year",
  "review.unused.body": "Ignoring shortens your list, and you can change it back at any time.",
  "review.slow_updates.title_one": "A subscription updates late",
  "review.slow_updates.title_other": "{count} subscriptions update late",
  "review.slow_updates.body":
    "Google reads subscribed calendars only a few times a day. Until then a guest can book over a new or moved event.",
  "review.repeated.title_one": "{count} event is in two calendars",
  "review.repeated.title_other": "{count} events are in two calendars",
  "review.repeated.body":
    "The same time is blocked only once, so your availability is right and there is nothing to change.",

  "review.use.block": "Blocks bookings",
  "review.use.show": "Does not block",
  "review.use.ignore": "Ignored",
  "review.do.block": "Block bookings",
  "review.do.show": "Stop blocking",
  "review.do.ignore": "Ignore",
  "review.done_one": "{count} calendar changed",
  "review.done_other": "{count} calendars changed",
  "review.undo": "Undo",

  "review.all": "All calendars",
  "review.all.description":
    "Ignored calendars never block bookings and stay out of this review. Nothing changes in Google, Outlook or your server.",
  "review.search": "Search calendars and accounts",
  "review.filter": "Show calendars",
  "review.filter.all": "All",
  "review.none": "No calendars match",
  "review.selected_one": "{count} selected",
  "review.selected_other": "{count} selected",
  "review.selectAll": "Select all",
  "review.select": "Select {calendar}",
  "review.useOf": "What {calendar} does",
  "review.kind.shared": "Shared with you",
  "review.kind.subscribed": "Subscription",
  "review.kind.reference": "Holidays and birthdays",
  "review.events_one": "{count} event in the next three months",
  "review.events_other": "{count} events in the next three months",
  "review.eventsFree_one": "{count} event in the next three months, marked as free",
  "review.eventsFree_other": "{count} events in the next three months, all marked as free",
  "review.lastEvent": "Last event in {when}",
  "review.noEvents": "No events for a year",
  "review.unread": "Could not be read",
} as const;
