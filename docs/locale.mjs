export const language = globalThis.document?.documentElement.lang ?? "ru";
export const t = (ru, en) => language === "en" ? en : ru;
