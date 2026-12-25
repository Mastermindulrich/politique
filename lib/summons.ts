/** "@politique", "@POLITIQUE", "@Politique" anywhere in the text, as its own word. */
export const summons = (text: string) => /(?:^|[^\w@])@politique(?![\w])/i.test(text);
