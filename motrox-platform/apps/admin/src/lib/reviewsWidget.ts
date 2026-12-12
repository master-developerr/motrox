// The home page's Google reviews widget: SociableKIT today, Trustindex as the one-click spare (and back again).
// The choice is saved with set_reviews_widget() and goes on the website when the admin publishes, like the Meta Pixel and Google Analytics.

export type ReviewsWidget = 'sociablekit' | 'trustindex';

export const WIDGET_NAMES: Record<ReviewsWidget, string> = { sociablekit: 'SociableKIT', trustindex: 'Trustindex' };

/** The widget a switch would go to. */
export const otherWidget = (w: ReviewsWidget): ReviewsWidget => (w === 'sociablekit' ? 'trustindex' : 'sociablekit');

/** Anything unexpected from the database is treated as the starting value, so the screen never breaks. */
export const asWidget = (v: unknown): ReviewsWidget => (v === 'trustindex' ? 'trustindex' : 'sociablekit');

/** Plain words for the errors the switch can return. Raw database text is never shown. */
export function widgetErrorMessage(message: string | undefined, stage: 'save' | 'publish'): string {
  const m = message ?? '';
  if (stage === 'publish') {
    return /publish_rate_limited/.test(m)
      ? 'The choice is saved, but too many releases were published in the last hour. Press Publish under Content in a little while.'
      : 'The choice is saved, but publishing did not work. Press Publish under Content.';
  }
  if (/owner_only/.test(m)) return 'Only an owner with a two-factor sign-in can switch the reviews widget.';
  return 'That did not work. Reload the page and try again.';
}
