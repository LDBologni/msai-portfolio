// Cloudflare Worker for leonardo-bologni.
//
// My page, photo, project pictures and resume.pdf are static assets: Cloudflare serves
// them directly from this folder, and this code only runs for a request that is NOT
// one of those files.
//
// This Worker does two things:
//  1. /assets/style.css and /assets/feedback.js: my page asks for ../../assets/... which
//     on this site means /assets/...  Those two files live on the class site, so we
//     fetch them from there.
//  2. /api/contact: receives my contact form and emails it to me with Resend.
// Everything else returns 404.
//
// Secrets (set with `wrangler secret put`, never written in any file):
//   RESEND_API_KEY  my Resend API key
//   CONTACT_TO      the email address where messages should arrive
// Optional:
//   CONTACT_FROM    the sender, e.g. "Website <hello@mydomain.com>". If it is not set we
//                   use Resend's test sender, which can only email the Resend account owner.

const CLASS_ASSETS = "https://rodolfocapdevilla-au.github.io/msai-portfolio/assets/";

// Only these two files are fetched from the class site (an exact list, not "anything").
const CLASS_FILES = new Set(["style.css", "feedback.js"]);

// Longest text we accept for each form box.
const MAX = { name: 100, phone: 40, email: 200, message: 5000 };

const DEFAULT_FROM = "Website contact <onboarding@resend.dev>";

// A small, plain thank-you / error page. It never repeats what the visitor typed.
function messagePage(title, text, status) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 20px;line-height:1.5}
a{color:#1a6fe0}</style></head>
<body><h1>${title}</h1><p>${text}</p><p><a href="/">Back to my page</a></p></body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

async function handleContact(request, env) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  }

  // Only accept the form when it was sent from this same site.
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    return new Response("Forbidden", { status: 403 });
  }

  // The keys must be set, or we cannot send anything.
  if (!env.RESEND_API_KEY || !env.CONTACT_TO) {
    console.error("Contact form is not set up: RESEND_API_KEY or CONTACT_TO is missing.");
    return messagePage("Not set up yet", "The contact form is not ready yet. Please try again later.", 500);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return messagePage("Something is missing", "Please fill in the form and try again.", 400);
  }
  const get = (key) => String(form.get(key) ?? "").trim();
  const name = get("name");
  const phone = get("phone");
  const email = get("email");
  const message = get("message");

  const tooLong = name.length > MAX.name || phone.length > MAX.phone ||
    email.length > MAX.email || message.length > MAX.message;
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!name || !email || !message || !validEmail || tooLong) {
    return messagePage(
      "Please check the form",
      "Name, a valid email and a message are needed, and the boxes cannot be too long.",
      400,
    );
  }

  // No line breaks in the subject, so nobody can sneak extra email headers in.
  const subject = `New message from ${name}`.replace(/[\r\n]+/g, " ").slice(0, 150);
  const text = [
    `Name: ${name}`,
    `Phone: ${phone || "(not given)"}`,
    `Email: ${email}`,
    "",
    "Message:",
    message,
  ].join("\n");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.CONTACT_FROM || DEFAULT_FROM,
      to: [env.CONTACT_TO],
      reply_to: email,
      subject,
      text,
    }),
  });

  if (!response.ok) {
    // Keep the details in the Worker logs only; the visitor gets a plain message.
    console.error("Resend refused the email:", response.status, await response.text());
    return messagePage("Could not send", "Sorry, your message could not be sent. Please try again later.", 502);
  }

  return messagePage("Message sent", "Thank you! I will get back to you soon.", 200);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/contact") {
      return handleContact(request, env);
    }

    const isRead = request.method === "GET" || request.method === "HEAD";
    if (isRead && url.pathname.startsWith("/assets/")) {
      const name = url.pathname.slice("/assets/".length);
      if (CLASS_FILES.has(name)) {
        const upstream = await fetch(CLASS_ASSETS + name, { method: request.method });
        // Pass the class site's answer straight through (file, type and status).
        return new Response(upstream.body, upstream);
      }
    }

    return new Response("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
