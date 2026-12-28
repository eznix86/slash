export type Question = { query: string; count: number };

export type Found = { title?: string; address: string; date?: string; text: string };

export type Service = {
  id: string;
  name: string;
  url: string;
  tool: string;
  keyed: { url: string; headers: (key: string) => Record<string, string> };
  argumentsFor: (question: Question, hasKey: boolean) => Record<string, unknown>;
  foundIn: (answer: string) => Found[] | string | undefined;
};

export const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
