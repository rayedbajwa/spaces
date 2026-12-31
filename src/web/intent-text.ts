/** Longest headline; the full text is in the tooltip and on the intent's page. */
export const HEADLINE_MAX = 140

/**
 * One line that names an intent. An intent written by a person is usually a
 * sentence; one made from a ticket is a title followed by the whole ticket
 * ("Title **Problem** … **Evidence** …"), sometimes with its line breaks gone.
 */
export function intentHeadline(text: string): string {
  const plain = (part: string) => part.replace(/^[\s#>*-]+/, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim()
  const firstLine = text.split('\n').map((line) => line.trim()).find((line) => plain(line)) ?? ''
  // The first bold or ## heading after the title starts the ticket's body.
  const heading = firstLine.slice(1).search(/\s(\*\*[A-Z][^*]{1,40}\*\*|#{2,6} )/)
  const line = plain(heading > 0 ? firstLine.slice(0, heading + 1) : firstLine)
  if (line.length <= HEADLINE_MAX) return line
  const cut = line.slice(0, HEADLINE_MAX)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), HEADLINE_MAX - 30)).trimEnd()}…`
}
