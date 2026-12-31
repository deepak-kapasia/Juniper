import mongoose from "mongoose";

const orderItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Product",
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  price: {
    type: Number,
    required: true,
    min: 0,
  },
  quantity: {
    type: Number,
    required: true,
    min: 1,
  },
  image: {
    type: String,
    required: true,
  },
});

const shippingAddressSchema = new mongoose.Schema({
  fullName: {
    type: String,
    required: true,
  },
  streetAddress: {
    type: String,
    required: true,
  },
  city: {
    type: String,
    required: true,
  },
  state: {
    type: String,
    required: true,
  },
  zipCode: {
    type: String,
    required: true,
  },
  phoneNumber: {
    type: String,
    required: true,
  },
});

const purchase = {
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  clerkId: {
    type: String,
    required: true,
  },
  orderItems: [orderItemSchema],
  shippingAddress: {
    type: shippingAddressSchema,
    required: true,
  },
  totalPrice: {
    type: Number,
    required: true,
    min: 0,
  },
};

const checkoutSchema = new mongoose.Schema({
  _id: String,
  intentId: String,
  ...purchase,
  amount: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now, expires: "30d" },
});

const orderSchema = new mongoose.Schema(
  {
    ...purchase,
    checkoutId: String,
    paymentResult: {
      id: String,
      status: String,
    },
    status: {
      type: String,
      enum: ["pending", "shipped", "delivered"],
      default: "pending",
    },
    deliveredAt: {
      type: Date,
    },
    shippedAt: {
      type: Date,
    },
  },
  { timestamps: true },
);

// Older records may have neither field, so only index populated IDs.
for (const field of ["paymentResult.id", "checkoutId"]) {
  orderSchema.index(
    { [field]: 1 },
    { unique: true, partialFilterExpression: { [field]: { $type: "string" } } },
  );
}

export const Checkout = mongoose.model("Checkout", checkoutSchema);
export const Order = mongoose.model("Order", orderSchema);
