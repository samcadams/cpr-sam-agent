/* ZPost's Foundry hooks (main.js installs every app's client.js when the module loads). */

import { MODULE_ID } from "../../scripts/config.js";

/*
 * A thread shared to chat (host.js _onZpostShare): the card's "Read the thread" opens the whole thread in its own
 * window, in the thread's look. The thread is the message's flag `sharedMail.html`, built by the host from the
 * stored mail (model.js shareCard), so anyone who sees the card can read it, mailbox or not.
 */
export function install() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!message.flags?.[MODULE_ID]?.sharedMail?.html) return;
    (html[0] ?? html).querySelector("[data-zp-shared]")?.addEventListener("click", event => {
      event.preventDefault();
      openShared(message);
    });
  });
}

function openShared(message) {
  const open = Object.values(ui.windows).find(w => w instanceof SharedThread && w.messageId === message.id);
  if (open) return open.bringToTop();
  new SharedThread(message).render(true);
}

class SharedThread extends Application {
  constructor(message) {
    super({ id: `agent-zp-shared-${message.id}` });
    this.messageId = message.id;
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      title: "ZPost",
      classes: ["agent-zp-window"],
      width: 620,
      height: Math.min(800, Math.round(window.innerHeight * 0.85)),
      resizable: true
    });
  }

  get shared() {
    return game.messages.get(this.messageId)?.flags?.[MODULE_ID]?.sharedMail ?? null;
  }

  get title() {
    return this.shared?.subject ? `ZPost: ${this.shared.subject}` : "ZPost";
  }

  async _renderInner() {
    const html = this.shared?.html;
    return $(`<div class="agent-zp-window-page">${html ?? `<p>This thread is gone from chat.</p>`}</div>`);
  }
}
