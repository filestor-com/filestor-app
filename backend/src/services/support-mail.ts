import type { OutboundEmail } from "./email-dispatcher.service";
import { renderSupportAlert, renderSupportReceipt } from "./email-templates.service";

const hosted = new Set(["https://filestor.com", "https://www.filestor.com"]);

export function supportConfirmation(send: (mail: OutboundEmail) => Promise<void>, origin: string, inbox?: string) {
  const site = new URL(origin).origin;
  const destination = inbox?.trim() ?? (hosted.has(site) ? "support@filestor.com" : "");

  async function deliver(mail: OutboundEmail) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        send(mail),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Support mail timed out")), 10_000); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  return async (to: string, number: number, token?: string) => {
    const url = site + "/support" + (token ? "" : `?caseNumber=${number}`);
    const receipt = deliver({
      to, subject: `Your Filestor support request — ${number}`, ...renderSupportReceipt(number, url, token),
    });
    const alert = destination && deliver({
      to: destination, subject: `New Filestor support ticket — ${number}`,
      ...renderSupportAlert(number, `${site}/admin/support?caseNumber=${number}`),
    }).catch(() => console.warn("Failed to deliver new support ticket alert"));
    const [result] = await Promise.allSettled([receipt, alert]);
    if (result.status === "rejected") throw result.reason;
  };
}
