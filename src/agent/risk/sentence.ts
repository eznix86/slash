export const PRODUCTION_SENTENCE = "This is a production machine.";

export const sentence = (says: string) => (/^\p{Lu}/u.test(says) ? says : `It ${says}.`);
