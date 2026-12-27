// @ts-check
/** @returns {Promise<void>} Lets the page draw and answer. Unlike a timer, it is as fast in a hidden tab. */
export const pause = () =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
