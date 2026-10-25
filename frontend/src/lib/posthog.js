// The browser singleton is initialized by public/index.html before the React entry runs.
const posthog = typeof window !== "undefined" ? window.posthog : undefined;

export default posthog;
