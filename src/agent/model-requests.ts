import type { Models } from "@earendil-works/pi-ai/models";

export type UsersRequests = {
  sessionId: () => string | undefined;
  longCache: boolean;
  summarized: (dollars: number) => Promise<void>;
  complete: Models["completeSimple"];
};

export function watchRequests(models: Models, { sessionId, longCache, summarized, complete }: UsersRequests): Models {
  const isUsers = (asked: string | undefined) => asked !== undefined && asked === sessionId();

  const streamSimple: Models["streamSimple"] = (model, context, options) => {
    const longer = longCache && isUsers(options?.sessionId) && options?.cacheRetention === undefined;
    return models.streamSimple(model, context, longer ? { ...options, cacheRetention: "long" } : options);
  };

  const completeSimple: Models["completeSimple"] = async (model, context, options) => {
    const message = await complete(model, context, options);
    if (isUsers(options?.sessionId)) await summarized(message.usage.cost.total);
    return message;
  };

  return new Proxy(models, {
    get(target, name) {
      if (name === "streamSimple") return streamSimple;
      if (name === "completeSimple") return completeSimple;
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
