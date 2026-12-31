import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware.js";
import { getUserOrders } from "../controllers/order.controller.js";

const router = Router();

// Only a verified payment webhook can create an order.
router.get("/", protectRoute, getUserOrders);

export default router;
