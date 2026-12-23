import test from "node:test";
import assert from "node:assert/strict";
import { detectOtp, detectOtpInMessage, detectLinks, getHeader, addressFromPath } from "../js/otp.js";

 test("detects a four-digit verification code in the MailHog example wording", () => {
  assert.equal(detectOtp("One-time verification code", "Please use the verification code below to complete your authentication process: 2146. This code will expire in 10 minutes."), "2146");
});

test("detects a six-digit OTP", () => {
  assert.equal(detectOtp("Your OTP", "Your one-time password is 583921. Do not share it."), "583921");
});

test("detects an alphanumeric verification code", () => {
  assert.equal(detectOtp("Verification code", "Use this verification code: A7B91C"), "A7B91C");
});

test("does not treat an ordinary year or expiry time as an OTP", () => {
  assert.equal(detectOtp("Welcome", "Your account was created in 2024. This link expires in 10 minutes."), null);
});

test("returns null when there is a number but no OTP context", () => {
  assert.equal(detectOtp("Invoice 4821", "Your order number is 4821."), null);
});

test("reads MailHog header arrays case-insensitively", () => {
  assert.equal(getHeader({ Content: { Headers: { subject: ["=?UTF-8?B?SGVsbG8=?="] } } }, "Subject"), "Hello");
});

test("formats MailHog path objects as email addresses", () => {
  assert.equal(addressFromPath({ Mailbox: "dev", Domain: "example.test" }), "dev@example.test");
});

test("reads codes next to HTML numeric entities", () => {
  assert.equal(detectOtp("Sign in", "<p>Your verification code&#58;&#160;<b>731904</b></p>"), "731904");
});

test("ignores a copyright year even near verification wording", () => {
  assert.equal(detectOtp("Document Verification Form", "Please verify the form. © 2026 Acme. All rights reserved."), null);
});

test("scans text and HTML bodies separately so a footer year never wins", () => {
  const text = "Please use the verification code below: 6612\n\n© 2026 Acme. All rights reserved.";
  const html = "One Time Verification - Acme. Please use the verification code below: 6612";
  assert.equal(detectOtpInMessage("One-time verification code", text, html), "6612");
  assert.equal(detectOtpInMessage("One-time verification code", "", html), "6612");
});

test("joins grouped codes and returns them without separators", () => {
  assert.equal(detectOtp("Login code", "Your login code is 123 456."), "123456");
  assert.equal(detectOtp("Sign in", "Your verification code: 1234-5678"), "12345678");
  assert.equal(detectOtp("Verify your account", "Enter AB12-CD34 to verify."), "AB12CD34");
});

test("accepts letters-only codes only right after the word code, in capitals", () => {
  assert.equal(detectOtp("Your sign-in", "Your code is QWERTY"), "QWERTY");
  assert.equal(detectOtp("Your sign-in", "OTP: ZXCVBN"), "ZXCVBN");
  assert.equal(detectOtp("Your sign-in", "Your code is below"), null);
  assert.equal(detectOtp("YOUR CODE", "YOUR CODE IS BELOW"), null);
});

test("knows the new context words", () => {
  assert.equal(detectOtp("2FA", "Here is 481516"), "481516");
  assert.equal(detectOtp("Security", "Your two-factor PIN is 9087"), "9087");
  assert.equal(detectOtp("Hello", "Use token 55AA77 to finish."), "55AA77");
});

test("does not mistake phone numbers, dates, prices, ZIP codes or order numbers for codes", () => {
  assert.equal(detectOtp("Login help", "Can't log in? Call 555 123 4567 or 555-123-4567."), null);
  assert.equal(detectOtp("Login help", "Can't log in? Call us at (555) 123-4567."), null);
  assert.equal(detectOtp("Your login", "Your card expires 12-2026. Next login on 2026-12-16."), null);
  assert.equal(detectOtp("Your login", "Your plan costs $1 299 per year, login to renew."), null);
  assert.equal(detectOtp("Hello", "Your verification is done. Acme Inc, 10 Main St, CA 90210-1234"), null);
  assert.equal(detectOtp("Login help", "Ref 123-456-789 was updated, please login."), null);
  assert.equal(detectOtp("Welcome", "Enable 2fa today. pre-2fa setup is easy."), null);
  assert.equal(detectOtp("Reset your password", "Click Reset password [http://localhost:3000/reset?token=abc]"), null);
  assert.equal(detectOtp("Login", "Write to help4321@example.test if login fails."), null);
});

test("prefers the real code over a phone number in the same email", () => {
  assert.equal(detectOtp("Your login code", "Code: 482 913. Need help? Call 555 123 4567."), "482913");
  assert.equal(detectOtp("Your login code", "Your code is 482913 10 minutes left."), "482913");
  assert.equal(detectOtp("Verify", "Your code:731904"), "731904");
});

test("finds the verification link and skips footer links", () => {
  const html = '<p><a href="https://app.test/unsubscribe?u=1">Unsubscribe</a> <a href="https://app.test/verify?token=a&amp;b=2">Verify email</a> <a href="https://app.test/privacy">Privacy</a></p>';
  assert.deepEqual(detectLinks(html, ""), { url: "https://app.test/verify?token=a&b=2", label: "Verify email" });
});

test("prefers a link whose text says what it does, even behind a tracking URL", () => {
  const html = '<a href="https://app.test/login">Log in</a> <a href="https://click.mail.test/ls/click?upn=XyZ">Reset password</a>';
  assert.equal(detectLinks(html, "").url, "https://click.mail.test/ls/click?upn=XyZ");
});

test("reads bare links from the text body", () => {
  assert.equal(detectLinks("", "Click Reset password [http://localhost:3000/reset?token=abc]. Thanks.").url, "http://localhost:3000/reset?token=abc");
  assert.equal(detectLinks("", "Confirm here: https://app.test/confirm/123.").url, "https://app.test/confirm/123");
});

test("returns null for ordinary emails, mailto links and unsubscribe-only emails", () => {
  assert.equal(detectLinks('<a href="https://shop.test/orders/42">View order</a> <a href="mailto:verify@x.test">Verify</a>', "Thanks for your order"), null);
  assert.equal(detectLinks('<a href="https://x.test/email/unsubscribe?verify=1">Unsubscribe</a>', ""), null);
});
