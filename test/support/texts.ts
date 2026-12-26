export const longAnswer = Array.from({ length: 40 }, (_, index) => `word${index} 🚀`).join(" ");

export const slowAnswer = Array.from({ length: 2000 }, (_, index) => `token${index}`).join(" ");

export const blockAnswer = Array.from({ length: 90 }, (_, index) => `sentence number ${index}`).join(". ");
