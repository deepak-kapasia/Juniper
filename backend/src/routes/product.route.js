import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware.js";
import { getAllProducts } from "../controllers/admin.controller.js";
import { getProductById } from "../controllers/product.controller.js";
import { getCatalog } from "../controllers/catalog.controller.js";

const router = Router();

router.get("/catalog", protectRoute, getCatalog);
router.get("/", protectRoute, getAllProducts);
router.get("/:id", protectRoute, getProductById);

export default router;
