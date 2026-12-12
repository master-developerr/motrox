import { describe, expect, it } from 'vitest';
import { asWidget, otherWidget, widgetErrorMessage, WIDGET_NAMES } from './reviewsWidget';

describe('reviews widget switch', () => {
  it('goes to the other widget and back', () => {
    expect(otherWidget('sociablekit')).toBe('trustindex');
    expect(otherWidget('trustindex')).toBe('sociablekit');
    expect(WIDGET_NAMES.trustindex).toBe('Trustindex');
  });
  it('treats anything unexpected as SociableKIT, the starting value', () => {
    expect(asWidget('trustindex')).toBe('trustindex');
    expect(asWidget('sociablekit')).toBe('sociablekit');
    for (const v of [null, undefined, '', 'elfsight', 7]) expect(asWidget(v)).toBe('sociablekit');
  });
  it('explains errors in plain words and never shows database text', () => {
    expect(widgetErrorMessage('owner_only', 'save')).toMatch(/owner/);
    expect(widgetErrorMessage('boom: relation "x" does not exist', 'save')).not.toMatch(/relation/);
    expect(widgetErrorMessage('publish_rate_limited', 'publish')).toMatch(/too many releases/);
    expect(widgetErrorMessage('anything', 'publish')).toMatch(/saved, but publishing did not work/);
  });
});
