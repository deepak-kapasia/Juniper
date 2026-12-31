import Stripe from "stripe";
import { ENV } from "../config/env.js";
import { CheckoutError, fulfillPayment, startCheckout } from "../services/checkout.js";

const stripe = new Stripe(ENV.STRIPE_SECRET_KEY);

export async function createPaymentIntent(req, res) {
  try {
    const intent = await startCheckout(stripe, req.user, req.body, req.get("Idempotency-Key"));
    if (
      intent.status === "succeeded" ||
      intent.status === "processing" ||
      intent.status === "canceled"
    ) {
      return res
        .status(409)
        .json({ error: "Payment already submitted or canceled. Check your orders." });
    }
    res.json({ clientSecret: intent.client_secret });
  } catch (error) {
    if (error instanceof CheckoutError) return res.status(error.status).json({ error: error.message });
    console.error("Payment intent creation failed", error.name);
    res.status(500).json({ error: "Failed to create payment intent" });
  }
}

export async function handleWebhook(req, res) {
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.get("stripe-signature"),
      ENV.STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    return res.status(400).json({ error: "Invalid webhook signature" });
  }
  if (event.type === "payment_intent.succeeded") {
    try {
      await fulfillPayment(event.data.object);
    } catch (error) {
      console.error("Payment fulfillment failed", event.id, error.message);
      return res.status(500).json({ error: "Payment fulfillment pending" });
    }
  }
  res.json({ received: true });
}
