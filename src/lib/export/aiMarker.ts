/**
 * The machine-readable mark an exported file carries when its text contains
 * AI-generated passages. Every format gets the same two values, in a standard
 * keyword field any reader shows and under a name software can look for.
 */

export const AI_CONTENT_KEYWORD = "Contains AI-generated text";

/** Name of the property, as IPTC defines it for media metadata. */
export const DIGITAL_SOURCE_TYPE_NAME = "DigitalSourceType";

/**
 * IPTC's term for content that is partly AI-generated. Not the "fully
 * generated" one: a note nearly always holds the user's own text as well.
 */
export const AI_DIGITAL_SOURCE_TYPE =
  "http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia";
