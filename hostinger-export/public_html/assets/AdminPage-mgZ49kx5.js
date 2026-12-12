import { _ as require_react, a as getFirebaseUserEmail, c as savePublicStoreSettings, d as subscribeAdminOrders, f as syncAdminOrderToFirestore, g as toThumbUrl, h as formatINR, i as auth, l as signInOwnerWithGoogle, m as COLLECTIONS, n as require_jsx_runtime, o as getFreshOwnerToken, p as upsertFirestoreProduct, r as OWNER_ADMIN_EMAIL, s as isVerifiedOwnerUser, t as useStore, u as signOutOwner, v as __toESM } from "./index-BEPfzudA.js";
// src/pages/AdminPage.tsx
var import_react = /* @__PURE__ */ __toESM(require_react(), 1);
var import_jsx_runtime = require_jsx_runtime();
function makeAdminHeaders(token, extra) {
	return {
		Authorization: `Bearer ${token}`,
		"X-Admin-Token": token,
		...extra || {}
	};
}
var ORDER_STATUS_OPTIONS = [
	"Awaiting Cashfree Payment",
	"Confirmed · Preparing Shipment (Est. 3-5 days)",
	"Packed · Ready for Pickup",
	"Shipped · In Transit",
	"Out for Delivery",
	"Delivered",
	"Cancelled"
];
var AdminErrorBoundary = class extends import_react.Component {
	constructor(props) {
		super(props);
		this.state = {
			hasError: false,
			errorMessage: ""
		};
	}
	static getDerivedStateFromError(err) {
		return {
			hasError: true,
			errorMessage: err?.message || "Unexpected admin error"
		};
	}
	componentDidCatch(error, info) {
		console.error("AdminPanel error:", error, info);
	}
	render() {
		if (this.state.hasError) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("main", {
			id: "main",
			style: {
				background: "var(--kz-paper)",
				minHeight: "72vh",
				padding: "44px 0 72px"
			},
			children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "page-width",
				style: { maxWidth: 540 },
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "acc-card",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
							style: {
								fontSize: 20,
								fontWeight: 800,
								marginBottom: 8
							},
							children: "Admin Session Error"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
							className: "muted",
							style: {
								fontSize: 13.5,
								marginBottom: 16
							},
							children: [
								"Unable to complete an admin database operation. Please verify you are signed in with the owner Google account (",
								OWNER_ADMIN_EMAIL,
								") and try again."
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "hz-btn",
							onClick: () => this.setState({
								hasError: false,
								errorMessage: ""
							}),
							children: "Retry"
						})
					]
				})
			})
		});
		return this.props.children;
	}
};
function firestoreSummaryToOrder(fs) {
	return {
		id: fs.id,
		ref: fs.ref,
		date: fs.date,
		status: fs.status,
		paymentStatus: fs.paymentStatus,
		paymentGateway: fs.paymentMethod === "SMB UPI" ? "smbupi" : "cashfree",
		items: [{
			id: `${fs.ref}_summary`,
			productId: "summary",
			title: fs.itemsSummary || "KidsZoon Order",
			price: fs.total,
			mrp: fs.total,
			image: "",
			size: "Standard",
			qty: 1,
			lineTotal: fs.total
		}],
		subtotal: fs.subtotal,
		discount: fs.discount,
		total: fs.total,
		address: {
			number: fs.customerMobile,
			email: "",
			fname: fs.customerName.split(" ")[0] || fs.customerName,
			lname: fs.customerName.split(" ").slice(1).join(" "),
			name: fs.customerName,
			pin: fs.customerPin,
			flat: "",
			area: "",
			landmark: "",
			city: fs.customerCity,
			state: fs.customerState
		},
		paymentMethod: fs.paymentMethod || "Cashfree",
		createdAt: fs.createdAtIso,
		updatedAt: fs.updatedAtIso
	};
}
var AdminPage = () => {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AdminErrorBoundary, { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AdminPageInner, {}) });
};
var AdminPageInner = () => {
	const { adminToken, adminEmail, setAdminSession, lastAdminEventTick, products: liveStoreProducts, showToast, navigate } = useStore();
	const [authError, setAuthError] = (0, import_react.useState)(null);
	const [backendAuthError, setBackendAuthError] = (0, import_react.useState)(null);
	const [authSubmitting, setAuthSubmitting] = (0, import_react.useState)(false);
	const [tab, setTab] = (0, import_react.useState)("cashfree");
	const [cfSettings, setCfSettings] = (0, import_react.useState)({
		enabled: true,
		appId: "",
		hasSecretKey: false,
		env: "production",
		updatedAt: ""
	});
	const [cfSecretInput, setCfSecretInput] = (0, import_react.useState)("");
	const [cfSaving, setCfSaving] = (0, import_react.useState)(false);
	const [cfTesting, setCfTesting] = (0, import_react.useState)(false);
	const [cfBanner, setCfBanner] = (0, import_react.useState)(null);
	const [pixelSettings, setPixelSettings] = (0, import_react.useState)({
		enabled: true,
		pixelId: "",
		updatedAt: ""
	});
	const [pixelSaving, setPixelSaving] = (0, import_react.useState)(false);
	const [pixelBanner, setPixelBanner] = (0, import_react.useState)(null);
	const [nodeOrders, setNodeOrders] = (0, import_react.useState)([]);
	const [fsOrders, setFsOrders] = (0, import_react.useState)([]);
	const [syncingOrderId, setSyncingOrderId] = (0, import_react.useState)(null);
	const syncedOrderSigRef = (0, import_react.useRef)(/* @__PURE__ */ new Map());
	const [chatMsgs, setChatMsgs] = (0, import_react.useState)([]);
	const [activePhone, setActivePhone] = (0, import_react.useState)("");
	const [replyText, setReplyText] = (0, import_react.useState)("");
	const [sendingReply, setSendingReply] = (0, import_react.useState)(false);
	const [adminProducts, setAdminProducts] = (0, import_react.useState)(liveStoreProducts);
	const [prodSearch, setProdSearch] = (0, import_react.useState)("");
	const [prodLimit, setProdLimit] = (0, import_react.useState)(24);
	const [newProdTitle, setNewProdTitle] = (0, import_react.useState)("");
	const [newProdCategory, setNewProdCategory] = (0, import_react.useState)("shirt-short");
	const [newProdPrice, setNewProdPrice] = (0, import_react.useState)("599");
	const [newProdMrp, setNewProdMrp] = (0, import_react.useState)("1499");
	const [newProdImage, setNewProdImage] = (0, import_react.useState)("");
	const [newProdOnHome, setNewProdOnHome] = (0, import_react.useState)(true);
	const [savingProdId, setSavingProdId] = (0, import_react.useState)(null);
	const [exportStatus, setExportStatus] = (0, import_react.useState)({
		zipReady: false,
		zipSizeBytes: 0,
		sqlReady: false,
		sqlSizeBytes: 0,
		readmeReady: false
	});
	const [downloadingExport, setDownloadingExport] = (0, import_react.useState)(null);
	const [hxUrl, setHxUrl] = (0, import_react.useState)("");
	const [hxDbName, setHxDbName] = (0, import_react.useState)("");
	const [hxDbUser, setHxDbUser] = (0, import_react.useState)("");
	const [hxDbPass, setHxDbPass] = (0, import_react.useState)("");
	const [hxCfAppId, setHxCfAppId] = (0, import_react.useState)("");
	const [hxCfSecret, setHxCfSecret] = (0, import_react.useState)("");
	const [hxPixelId, setHxPixelId] = (0, import_react.useState)("");
	const adminOrders = (0, import_react.useMemo)(() => {
		const byRef = /* @__PURE__ */ new Map();
		for (const o of fsOrders) byRef.set(o.ref, o);
		for (const o of nodeOrders) byRef.set(o.ref, o);
		return Array.from(byRef.values()).sort((a, b) => {
			const ta = Date.parse(a.updatedAt || a.createdAt || "") || 0;
			return (Date.parse(b.updatedAt || b.createdAt || "") || 0) - ta;
		});
	}, [fsOrders, nodeOrders]);
	const loadAdminData = (0, import_react.useCallback)(async (overrideToken) => {
		const activeToken = overrideToken || adminToken;
		if (!activeToken) return;
		const fetchAll = (tok) => {
			const headers = makeAdminHeaders(tok);
			return Promise.all([
				fetch("/api/admin/cashfree", { headers }),
				fetch("/api/admin/pixel", { headers }),
				fetch("/api/admin/orders", { headers }),
				fetch("/api/admin/chats", { headers }),
				fetch("/api/admin/products", { headers }),
				fetch("/api/admin/export/status", { headers })
			]);
		};
		try {
			let [cfRes, pxRes, ordRes, chatRes, prodRes, expRes] = await fetchAll(activeToken);
			if (cfRes.status === 401 || ordRes.status === 401) {
				const freshToken = await getFreshOwnerToken(true);
				if (freshToken) {
					setAdminSession(freshToken, getFirebaseUserEmail(auth.currentUser) || adminEmail || "kidezonewestyle1@gmail.com");
					[cfRes, pxRes, ordRes, chatRes, prodRes, expRes] = await fetchAll(freshToken);
				}
			}
			if (cfRes.status === 401 || ordRes.status === 401) {
				const errPayload = await (cfRes.status === 401 ? cfRes : ordRes).json().catch(() => ({}));
				const errMsg = typeof errPayload?.error === "string" && errPayload.error || "Backend could not verify admin token (HTTP 401).";
				if (!isVerifiedOwnerUser(auth.currentUser)) {
					setAdminSession(null, null);
					setAuthError(errMsg);
					return;
				}
				setBackendAuthError(errMsg);
				return;
			}
			setBackendAuthError(null);
			if (cfRes.ok) {
				const cfData = await cfRes.json();
				setCfSettings(cfData);
			}
			if (pxRes.ok) {
				const pxData = await pxRes.json();
				setPixelSettings(pxData);
			}
			if (ordRes.ok) {
				const ordData = await ordRes.json();
				if (Array.isArray(ordData.orders)) {
					const loaded = ordData.orders;
					setNodeOrders(loaded);
					for (const ord of loaded) {
						const sig = `${ord.status}|${ord.paymentStatus || ""}`;
						if (syncedOrderSigRef.current.get(ord.ref) !== sig) {
							syncedOrderSigRef.current.set(ord.ref, sig);
							syncAdminOrderToFirestore(ord).catch(() => {});
						}
					}
				}
			}
			if (chatRes.ok) {
				const chatData = await chatRes.json();
				if (Array.isArray(chatData.messages)) {
					setChatMsgs(chatData.messages);
					if (chatData.messages.length > 0) setActivePhone((prev) => prev || chatData.messages[chatData.messages.length - 1].phone);
				}
			}
			if (prodRes.ok) {
				const prodData = await prodRes.json();
				if (Array.isArray(prodData.products)) setAdminProducts(prodData.products);
			}
			if (expRes.ok) {
				const expData = await expRes.json();
				setExportStatus(expData);
			}
		} catch {}
	}, [
		adminToken,
		adminEmail,
		setAdminSession
	]);
	(0, import_react.useEffect)(() => {
		if (!adminToken) return;
		loadAdminData();
		const unsubOrders = subscribeAdminOrders((fsList) => {
			setFsOrders(fsList.map(firestoreSummaryToOrder));
		});
		return () => unsubOrders();
	}, [
		adminToken,
		lastAdminEventTick,
		loadAdminData
	]);
	const handleGoogleSignIn = async () => {
		setAuthError(null);
		setBackendAuthError(null);
		setAuthSubmitting(true);
		try {
			const fbUser = await signInOwnerWithGoogle();
			const token = await fbUser.getIdToken(true);
			setAdminSession(token, getFirebaseUserEmail(fbUser) || "kidezonewestyle1@gmail.com");
			showToast("Signed in as store owner");
		} catch (err) {
			setAuthError(err instanceof Error ? err.message : `Google sign-in failed. Please use ${OWNER_ADMIN_EMAIL}.`);
		} finally {
			setAuthSubmitting(false);
		}
	};
	const handleSignOut = async () => {
		setBackendAuthError(null);
		await signOutOwner().catch(() => {});
		setAdminSession(null, null);
		showToast("Signed out");
	};
	const handleSaveCashfree = async (e) => {
		e.preventDefault();
		if (!adminToken) return;
		setCfSaving(true);
		setCfBanner(null);
		try {
			const resp = await fetch("/api/admin/cashfree", {
				method: "PUT",
				headers: makeAdminHeaders(adminToken, { "Content-Type": "application/json" }),
				body: JSON.stringify({
					appId: cfSettings.appId,
					secretKey: cfSecretInput.trim() || void 0,
					env: cfSettings.env,
					enabled: cfSettings.enabled
				})
			});
			const data = await resp.json().catch(() => ({}));
			if (!resp.ok) {
				setCfBanner({
					type: "err",
					text: data.error || "Could not save Cashfree keys."
				});
				return;
			}
			const savedCf = data;
			setCfSettings(savedCf);
			setCfSecretInput("");
			await savePublicStoreSettings({
				cashfreeEnabled: savedCf.enabled,
				cashfreeEnv: savedCf.env,
				facebookPixelEnabled: pixelSettings.enabled,
				facebookPixelId: pixelSettings.pixelId
			}).catch(() => {});
			setCfBanner({
				type: "ok",
				text: "Payment gateway updated & synced in real time."
			});
			showToast("Cashfree gateway saved");
		} catch {
			setCfBanner({
				type: "err",
				text: "Network error saving Cashfree settings."
			});
		} finally {
			setCfSaving(false);
		}
	};
	const handleTestCashfree = async () => {
		if (!adminToken) return;
		setCfTesting(true);
		setCfBanner(null);
		try {
			const resp = await fetch("/api/admin/cashfree/test", {
				method: "POST",
				headers: makeAdminHeaders(adminToken)
			});
			const data = await resp.json().catch(() => ({}));
			if (data.settings) setCfSettings(data.settings);
			if (!resp.ok || !data.ok) setCfBanner({
				type: "err",
				text: data.error || "Cashfree API verification failed."
			});
			else setCfBanner({
				type: "ok",
				text: data.message || "Cashfree API keys verified!"
			});
		} catch {
			setCfBanner({
				type: "err",
				text: "Failed to reach Cashfree verification endpoint."
			});
		} finally {
			setCfTesting(false);
		}
	};
	const handleSavePixel = async (e) => {
		e.preventDefault();
		if (!adminToken) return;
		setPixelSaving(true);
		setPixelBanner(null);
		const cleanId = pixelSettings.pixelId.trim();
		if (cleanId && !/^\d{10,22}$/.test(cleanId)) {
			setPixelBanner({
				type: "err",
				text: "Facebook Pixel ID must be a 10 to 22 digit number (e.g. 1146580841571722)."
			});
			setPixelSaving(false);
			return;
		}
		try {
			const resp = await fetch("/api/admin/pixel", {
				method: "PUT",
				headers: makeAdminHeaders(adminToken, { "Content-Type": "application/json" }),
				body: JSON.stringify({
					pixelId: cleanId,
					enabled: pixelSettings.enabled
				})
			});
			const data = await resp.json().catch(() => ({}));
			if (!resp.ok) {
				setPixelBanner({
					type: "err",
					text: data.error || "Could not save Facebook Pixel."
				});
				return;
			}
			const savedPx = data;
			setPixelSettings(savedPx);
			await savePublicStoreSettings({
				cashfreeEnabled: cfSettings.enabled,
				cashfreeEnv: cfSettings.env,
				facebookPixelEnabled: savedPx.enabled,
				facebookPixelId: savedPx.pixelId
			}).catch(() => {});
			setPixelBanner({
				type: "ok",
				text: cleanId ? `Facebook Pixel ${cleanId} updated live across storefront!` : "Facebook Pixel cleared."
			});
			showToast("Facebook Pixel updated live");
		} catch {
			setPixelBanner({
				type: "err",
				text: "Network error saving Facebook Pixel."
			});
		} finally {
			setPixelSaving(false);
		}
	};
	const handleUpdateOrderStatus = async (orderId, nextStatus) => {
		if (!adminToken) return;
		try {
			const resp = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
				method: "PATCH",
				headers: makeAdminHeaders(adminToken, { "Content-Type": "application/json" }),
				body: JSON.stringify({ status: nextStatus })
			});
			const data = await resp.json().catch(() => ({}));
			if (resp.ok && data.order) {
				const updatedOrder = data.order;
				setNodeOrders((prev) => prev.map((o) => o.id === updatedOrder.id ? updatedOrder : o));
				await syncAdminOrderToFirestore(updatedOrder).catch(() => {});
				showToast("Order status updated live");
			} else showToast(data.error || "Could not update order");
		} catch {
			showToast("Network error updating order");
		}
	};
	const handleSyncPayment = async (orderId) => {
		if (!adminToken) return;
		setSyncingOrderId(orderId);
		try {
			const resp = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/sync-payment`, {
				method: "POST",
				headers: makeAdminHeaders(adminToken)
			});
			const data = await resp.json().catch(() => ({}));
			if (resp.ok && data.order) {
				const updatedOrder = data.order;
				setNodeOrders((prev) => prev.map((o) => o.id === updatedOrder.id ? updatedOrder : o));
				await syncAdminOrderToFirestore(updatedOrder).catch(() => {});
				showToast(`Cashfree status: ${updatedOrder.paymentStatus}`);
			} else showToast(data.error || "Could not sync Cashfree status");
		} catch {
			showToast("Sync request failed");
		} finally {
			setSyncingOrderId(null);
		}
	};
	const handleSendAdminReply = async (e) => {
		e.preventDefault();
		if (!adminToken || !activePhone || !replyText.trim()) return;
		setSendingReply(true);
		try {
			if ((await fetch("/api/admin/chats/reply", {
				method: "POST",
				headers: makeAdminHeaders(adminToken, { "Content-Type": "application/json" }),
				body: JSON.stringify({
					phone: activePhone,
					body: replyText.trim()
				})
			})).ok) {
				setReplyText("");
				loadAdminData();
			}
		} finally {
			setSendingReply(false);
		}
	};
	const handleAddProduct = async (e) => {
		e.preventDefault();
		if (!adminToken) return;
		setSavingProdId("__NEW__");
		try {
			const resp = await fetch("/api/admin/products", {
				method: "POST",
				headers: makeAdminHeaders(adminToken, { "Content-Type": "application/json" }),
				body: JSON.stringify({
					title: newProdTitle.trim(),
					category: newProdCategory,
					price: Number(newProdPrice),
					mrp: Number(newProdMrp),
					image: newProdImage.trim(),
					onHome: newProdOnHome
				})
			});
			const data = await resp.json().catch(() => ({}));
			if (resp.ok && data.product) {
				const added = data.product;
				setAdminProducts((prev) => [added, ...prev]);
				await upsertFirestoreProduct(added).catch(() => {});
				setNewProdTitle("");
				setNewProdImage("");
				showToast("Product published live to storefront");
			} else showToast(data.error || "Could not add product");
		} finally {
			setSavingProdId(null);
		}
	};
	const handlePatchProduct = async (productId, patch) => {
		if (!adminToken) return;
		setSavingProdId(productId);
		try {
			const resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
				method: "PATCH",
				headers: makeAdminHeaders(adminToken, { "Content-Type": "application/json" }),
				body: JSON.stringify(patch)
			});
			const data = await resp.json().catch(() => ({}));
			if (resp.ok && data.product) {
				const updated = data.product;
				setAdminProducts((prev) => prev.map((p) => p.id === updated.id ? updated : p));
				await upsertFirestoreProduct(updated).catch(() => {});
				showToast("Product updated in real time");
			} else showToast(data.error || "Update failed");
		} finally {
			setSavingProdId(null);
		}
	};
	const handleDownloadExport = async (kind, filename) => {
		if (!adminToken) return;
		setDownloadingExport(kind);
		try {
			const resp = await fetch(`/api/admin/export/${kind}`, { headers: makeAdminHeaders(adminToken) });
			if (!resp.ok) {
				const err = await resp.json().catch(() => ({}));
				showToast(err.error || `Could not download ${filename}`);
				return;
			}
			const blob = await resp.blob();
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = filename;
			document.body.appendChild(a);
			a.click();
			a.remove();
			URL.revokeObjectURL(url);
			showToast(`${filename} downloaded`);
		} catch {
			showToast("Download failed");
		} finally {
			setDownloadingExport(null);
		}
	};
	const handleBuildReadyZip = async (e) => {
		e.preventDefault();
		if (!adminToken) return;
		setDownloadingExport("custom");
		try {
			const resp = await fetch("/api/admin/export/custom-zip", {
				method: "POST",
				headers: makeAdminHeaders(adminToken, { "Content-Type": "application/json" }),
				body: JSON.stringify({
					appUrl: hxUrl.trim(),
					dbName: hxDbName.trim(),
					dbUser: hxDbUser.trim(),
					dbPass: hxDbPass,
					cashfreeAppId: hxCfAppId.trim() || cfSettings.appId,
					cashfreeSecretKey: hxCfSecret.trim(),
					cashfreeEnv: cfSettings.env,
					facebookPixelId: hxPixelId.trim() || pixelSettings.pixelId
				})
			});
			if (!resp.ok) {
				const err = await resp.json().catch(() => ({}));
				showToast(err.error || "Could not generate ready ZIP");
				return;
			}
			const blob = await resp.blob();
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = "kidszoon-hostinger-ready.zip";
			document.body.appendChild(a);
			a.click();
			a.remove();
			URL.revokeObjectURL(url);
			showToast("Ready-to-drop kidszoon-hostinger-ready.zip downloaded!");
		} catch {
			showToast("Failed to build Hostinger ready ZIP");
		} finally {
			setDownloadingExport(null);
		}
	};
	const filteredAdminProducts = (0, import_react.useMemo)(() => {
		const q = prodSearch.trim().toLowerCase();
		if (!q) return adminProducts;
		return adminProducts.filter((p) => p.title.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || p.categoryLabel.toLowerCase().includes(q));
	}, [adminProducts, prodSearch]);
	const chatPhones = (0, import_react.useMemo)(() => {
		const map = /* @__PURE__ */ new Map();
		for (const m of chatMsgs) map.set(m.phone, {
			phone: m.phone,
			name: m.customerName || "Shopper",
			lastBody: m.body,
			time: m.createdAt
		});
		return Array.from(map.values()).reverse();
	}, [chatMsgs]);
	const activeChatThread = (0, import_react.useMemo)(() => chatMsgs.filter((m) => m.phone === activePhone), [chatMsgs, activePhone]);
	const paidRevenue = (0, import_react.useMemo)(() => adminOrders.filter((o) => o.paymentStatus === "PAID").reduce((sum, o) => sum + (o.total || 0), 0), [adminOrders]);
	const webhookUrl = `${window.location.origin}/api/payments/cashfree/webhook`;
	if (!adminToken) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("main", {
		id: "main",
		style: {
			background: "var(--kz-paper)",
			minHeight: "72vh",
			padding: "44px 0 72px"
		},
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "page-width",
			style: { maxWidth: 480 },
			children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "acc-card",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
						style: {
							fontSize: 22,
							fontWeight: 800,
							marginBottom: 8
						},
						children: "Owner Admin Sign In"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "muted",
						style: {
							marginBottom: 20,
							fontSize: 13.5
						},
						children: [
							"Restricted to the store owner Google account (",
							OWNER_ADMIN_EMAIL,
							"). Sign in to manage Cashfree keys, live orders, products, and Facebook Pixel."
						]
					}),
					authError && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "kzx-msg error",
						style: { marginBottom: 14 },
						children: authError
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "hz-btn hz-btn--block",
						disabled: authSubmitting,
						onClick: handleGoogleSignIn,
						children: authSubmitting ? "Signing in…" : "Sign in with Google"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						style: {
							marginTop: 14,
							textAlign: "center"
						},
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "hz-btn hz-btn--secondary",
							style: { fontSize: 13 },
							onClick: () => navigate("/"),
							children: "Back to Storefront"
						})
					})
				]
			})
		})
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("main", {
		id: "main",
		style: {
			background: "var(--kz-paper)",
			minHeight: "76vh",
			padding: "32px 0 72px"
		},
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "page-width",
			style: { maxWidth: 1120 },
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					style: {
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						flexWrap: "wrap",
						gap: 16,
						marginBottom: 24,
						paddingBottom: 18,
						borderBottom: "1px solid var(--c2)"
					},
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
						className: "h3",
						style: { margin: 0 },
						children: "KidsZoon Owner Admin"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "muted",
						style: {
							margin: "4px 0 0",
							fontSize: 13
						},
						children: ["Signed in as ", /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: adminEmail })]
					})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						style: {
							display: "flex",
							gap: 10,
							flexWrap: "wrap"
						},
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "hz-btn hz-btn--secondary",
							onClick: () => navigate("/"),
							children: "View Storefront"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "hz-btn",
							onClick: handleSignOut,
							children: "Sign out"
						})]
					})]
				}),
				backendAuthError && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "kzx-msg error",
					style: {
						marginBottom: 20,
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						flexWrap: "wrap",
						gap: 12
					},
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: backendAuthError }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "hz-btn hz-btn--secondary",
						style: {
							minHeight: 34,
							padding: "0 14px",
							fontSize: 12
						},
						onClick: async () => {
							const fresh = await getFreshOwnerToken(true);
							await loadAdminData(fresh || void 0);
						},
						children: "Retry Session"
					})]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					style: {
						display: "grid",
						gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
						gap: 14,
						marginBottom: 24
					},
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "acc-card",
							style: {
								margin: 0,
								background: "var(--kz-yellow)"
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 12,
										fontWeight: 700,
										opacity: .8
									},
									children: "Cashfree Gateway"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 20,
										fontWeight: 800,
										marginTop: 4
									},
									children: cfSettings.appId && cfSettings.hasSecretKey ? cfSettings.enabled ? `Active (${cfSettings.env.toUpperCase()})` : "Paused" : "Add API Keys"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 12,
										marginTop: 4
									},
									children: "Hosted payment link flow (2022-01-01)"
								})
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "acc-card",
							style: {
								margin: 0,
								background: "var(--kz-teal)"
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 12,
										fontWeight: 700,
										opacity: .8
									},
									children: "Live Orders"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 24,
										fontWeight: 800,
										marginTop: 4
									},
									children: adminOrders.length
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 12,
										marginTop: 4
									},
									children: "Real-time order updates"
								})
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "acc-card",
							style: {
								margin: 0,
								background: "var(--kz-blush)"
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 12,
										fontWeight: 700,
										opacity: .8
									},
									children: "Facebook (Meta) Pixel"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 18,
										fontWeight: 800,
										marginTop: 4,
										wordBreak: "break-all"
									},
									children: pixelSettings.pixelId ? pixelSettings.enabled ? pixelSettings.pixelId : "Paused" : "Not Set"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										fontSize: 12,
										marginTop: 4
									},
									children: [
										"Paid Revenue: ",
										formatINR(paidRevenue),
										" · ",
										adminProducts.filter((p) => !p.hidden).length,
										" items"
									]
								})
							]
						})
					]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					style: {
						display: "flex",
						gap: 10,
						flexWrap: "wrap",
						marginBottom: 22
					},
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: `hz-pill ${tab === "cashfree" ? "is-active" : ""}`,
							onClick: () => setTab("cashfree"),
							children: "Cashfree & Facebook Pixel"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: `hz-pill ${tab === "orders" ? "is-active" : ""}`,
							onClick: () => setTab("orders"),
							children: [
								"Live Orders (",
								adminOrders.length,
								")"
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: `hz-pill ${tab === "products" ? "is-active" : ""}`,
							onClick: () => setTab("products"),
							children: [
								"Products (",
								adminProducts.length,
								")"
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: `hz-pill ${tab === "chat" ? "is-active" : ""}`,
							onClick: () => setTab("chat"),
							children: [
								"Customer Chat (",
								chatPhones.length,
								")"
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: `hz-pill ${tab === "hostinger" ? "is-active" : ""}`,
							onClick: () => setTab("hostinger"),
							children: "Hostinger Export (ZIP + SQL)"
						})
					]
				}),
				tab === "cashfree" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "acc-card",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							style: {
								display: "flex",
								justifyContent: "space-between",
								alignItems: "flex-start",
								flexWrap: "wrap",
								gap: 12,
								marginBottom: 20,
								paddingBottom: 16,
								borderBottom: "1px solid var(--c2)"
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
								style: {
									fontSize: 20,
									fontWeight: 800,
									marginBottom: 4
								},
								children: "Cashfree Payment Gateway"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
								className: "muted",
								style: {
									margin: 0,
									fontSize: 13.5
								},
								children: "Enter your Cashfree Public Key (App ID) and Secret Key to enable instant hosted Cashfree checkout."
							})] }), cfSettings.lastVerifyStatus && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
								style: {
									fontSize: 12,
									fontWeight: 700,
									padding: "5px 12px",
									borderRadius: 99,
									background: cfSettings.lastVerifyStatus.startsWith("Connected") ? "#e6f7ee" : "#fdecea",
									color: cfSettings.lastVerifyStatus.startsWith("Connected") ? "#0a7a42" : "#b3261e"
								},
								children: cfSettings.lastVerifyStatus
							})]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
							onSubmit: handleSaveCashfree,
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "grid",
										gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
										gap: 16
									},
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "cfAppId",
												children: "Public Key / App ID"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "cfAppId",
												type: "text",
												className: "form-control",
												placeholder: "Enter Cashfree Public Key (App ID)",
												required: true,
												value: cfSettings.appId,
												onChange: (e) => setCfSettings((prev) => ({
													...prev,
													appId: e.target.value
												}))
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
												className: "form-label",
												htmlFor: "cfSecret",
												children: [
													"Secret Key",
													" ",
													cfSettings.hasSecretKey && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
														style: {
															color: "#0a7a42",
															marginLeft: 6
														},
														children: "✓ Saved securely"
													})
												]
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "cfSecret",
												type: "password",
												className: "form-control",
												placeholder: cfSettings.hasSecretKey ? "•••••••••••••••• (leave blank to keep current)" : "Enter Cashfree Secret Key",
												required: !cfSettings.hasSecretKey,
												value: cfSecretInput,
												onChange: (e) => setCfSecretInput(e.target.value)
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "cfEnv",
												children: "Environment"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", {
												id: "cfEnv",
												className: "form-select",
												value: cfSettings.env,
												onChange: (e) => setCfSettings((prev) => ({
													...prev,
													env: e.target.value === "sandbox" ? "sandbox" : "production"
												})),
												children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
													value: "production",
													children: "Production (api.cashfree.com)"
												}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
													value: "sandbox",
													children: "Sandbox (sandbox.cashfree.com)"
												})]
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
											className: "hz-field",
											style: {
												display: "flex",
												alignItems: "center",
												paddingTop: 22
											},
											children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
												style: {
													display: "flex",
													alignItems: "center",
													gap: 10,
													cursor: "pointer",
													margin: 0,
													fontWeight: 700,
													fontSize: 14
												},
												children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
													type: "checkbox",
													checked: cfSettings.enabled,
													onChange: (e) => setCfSettings((prev) => ({
														...prev,
														enabled: e.target.checked
													})),
													style: {
														width: 18,
														height: 18
													}
												}), "Active on Storefront Checkout"]
											})
										})
									]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										background: "#faf9f4",
										border: "1px solid var(--c2)",
										borderRadius: 8,
										padding: 14,
										marginTop: 8,
										marginBottom: 18,
										fontSize: 13
									},
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Real-Time Sync Active (Only API Key & Secret Key needed):" }),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
											className: "muted",
											style: {
												margin: "4px 0 8px",
												fontSize: 12.5
											},
											children: [
												"For serverless hosting (Netlify), also set ",
												/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "CASHFREE_APP_ID" }),
												", ",
												/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "CASHFREE_SECRET_KEY" }),
												", and ",
												/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "CASHFREE_ENV=production" }),
												" in Environment Variables so cold checkout lambdas stay ready. Callback webhook URL:"
											]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											style: {
												display: "flex",
												gap: 10,
												alignItems: "center",
												flexWrap: "wrap",
												marginTop: 6
											},
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", {
												style: {
													background: "#fff",
													padding: "6px 10px",
													borderRadius: 6,
													border: "1px solid var(--c2)",
													wordBreak: "break-all"
												},
												children: webhookUrl
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
												type: "button",
												className: "hz-btn hz-btn--secondary",
												style: {
													minHeight: 34,
													padding: "0 14px",
													fontSize: 12
												},
												onClick: () => {
													navigator.clipboard?.writeText(webhookUrl);
													showToast("Webhook URL copied");
												},
												children: "Copy URL"
											})]
										})
									]
								}),
								cfBanner && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									className: `kzx-msg ${cfBanner.type === "err" ? "error" : "info"}`,
									style: { marginBottom: 16 },
									children: cfBanner.text
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										gap: 12,
										flexWrap: "wrap"
									},
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "submit",
										className: "hz-btn",
										disabled: cfSaving,
										children: cfSaving ? "Saving…" : "Save Payment Gateway"
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "hz-btn hz-btn--secondary",
										disabled: cfTesting || !cfSettings.appId || !cfSettings.hasSecretKey,
										onClick: handleTestCashfree,
										children: cfTesting ? "Testing Keys…" : "Test API Connection"
									})]
								})
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							style: {
								marginTop: 32,
								paddingTop: 28,
								borderTop: "2px dashed var(--c2)"
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								style: {
									display: "flex",
									justifyContent: "space-between",
									alignItems: "flex-start",
									flexWrap: "wrap",
									gap: 12,
									marginBottom: 18
								},
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
									style: {
										fontSize: 20,
										fontWeight: 800,
										marginBottom: 4
									},
									children: "Facebook (Meta) Pixel"
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
									className: "muted",
									style: {
										margin: 0,
										fontSize: 13.5
									},
									children: "Add or change your Facebook Pixel ID here — storefront PageView, ViewContent, AddToCart, InitiateCheckout & Purchase events update in real time."
								})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									style: {
										fontSize: 12,
										fontWeight: 700,
										padding: "5px 12px",
										borderRadius: 99,
										background: pixelSettings.pixelId && pixelSettings.enabled ? "#e6f7ee" : "#fff4e5",
										color: pixelSettings.pixelId && pixelSettings.enabled ? "#0a7a42" : "#8a5300"
									},
									children: pixelSettings.pixelId ? pixelSettings.enabled ? `Active (${pixelSettings.pixelId})` : "Paused" : "Not Configured"
								})]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
								onSubmit: handleSavePixel,
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
										style: {
											display: "grid",
											gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
											gap: 16
										},
										children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "fbPixelId",
												children: "Facebook Pixel ID"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "fbPixelId",
												type: "text",
												inputMode: "numeric",
												className: "form-control",
												placeholder: "e.g. 1146580841571722",
												value: pixelSettings.pixelId,
												onChange: (e) => setPixelSettings((prev) => ({
													...prev,
													pixelId: e.target.value.replace(/[^\d]/g, "")
												}))
											})]
										}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
											className: "hz-field",
											style: {
												display: "flex",
												alignItems: "center",
												paddingTop: 22
											},
											children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
												style: {
													display: "flex",
													alignItems: "center",
													gap: 10,
													cursor: "pointer",
													margin: 0,
													fontWeight: 700,
													fontSize: 14
												},
												children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
													type: "checkbox",
													checked: pixelSettings.enabled,
													onChange: (e) => setPixelSettings((prev) => ({
														...prev,
														enabled: e.target.checked
													})),
													style: {
														width: 18,
														height: 18
													}
												}), "Active on Storefront"]
											})
										})]
									}),
									pixelBanner && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
										className: `kzx-msg ${pixelBanner.type === "err" ? "error" : "info"}`,
										style: { marginBottom: 16 },
										children: pixelBanner.text
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
										style: {
											display: "flex",
											gap: 12,
											flexWrap: "wrap"
										},
										children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
											type: "submit",
											className: "hz-btn",
											disabled: pixelSaving,
											children: pixelSaving ? "Saving…" : "Save Facebook Pixel"
										})
									})
								]
							})]
						})
					]
				}),
				tab === "orders" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "acc-card",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
						style: {
							fontSize: 20,
							fontWeight: 800,
							marginBottom: 16
						},
						children: "Real-Time Orders & Cashfree Payments"
					}), adminOrders.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "muted",
						children: "No orders yet. Orders placed on checkout will appear here live via WebSocket."
					}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						style: {
							display: "flex",
							flexDirection: "column",
							gap: 14
						},
						children: adminOrders.map((ord) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							style: {
								border: "1px solid var(--c2)",
								borderRadius: 10,
								padding: 16,
								background: "#fff"
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										flexWrap: "wrap",
										gap: 10,
										marginBottom: 10
									},
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("strong", {
											style: { fontSize: 16 },
											children: ["Order #", ord.ref]
										}),
										" ",
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
											className: "muted",
											style: { fontSize: 13 },
											children: ["· ", ord.date]
										})
									] }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
										style: {
											display: "flex",
											gap: 8,
											alignItems: "center",
											flexWrap: "wrap"
										},
										children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
											style: {
												fontSize: 11,
												fontWeight: 800,
												padding: "4px 10px",
												borderRadius: 99,
												background: ord.paymentStatus === "PAID" ? "#e6f7ee" : ord.paymentStatus === "FAILED" ? "#fdecea" : "#fff4e5",
												color: ord.paymentStatus === "PAID" ? "#0a7a42" : ord.paymentStatus === "FAILED" ? "#b3261e" : "#8a5300"
											},
											children: [
												ord.paymentMethod,
												" · ",
												ord.paymentStatus || "PENDING"
											]
										}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
											style: { fontSize: 16 },
											children: formatINR(ord.total)
										})]
									})]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										fontSize: 13,
										marginBottom: 10
									},
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("strong", { children: [
											ord.address.fname,
											" ",
											ord.address.lname
										] }),
										" ",
										ord.address.number ? `(+91 ${ord.address.number}) — ` : "",
										[
											ord.address.flat,
											ord.address.area,
											ord.address.city,
											ord.address.state
										].filter(Boolean).join(", "),
										ord.address.pin ? ` - ${ord.address.pin}` : ""
									]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: {
										fontSize: 12.5,
										background: "#faf9f4",
										padding: "8px 12px",
										borderRadius: 6,
										marginBottom: 12
									},
									children: ord.items.map((it) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
										style: {
											display: "flex",
											justifyContent: "space-between",
											padding: "2px 0"
										},
										children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
											it.title,
											" (",
											it.size,
											it.color ? `, ${it.color}` : "",
											") × ",
											it.qty
										] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: formatINR(it.lineTotal ?? it.price * it.qty) })]
									}, it.id))
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										flexWrap: "wrap",
										gap: 10
									},
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
										style: {
											display: "flex",
											alignItems: "center",
											gap: 8,
											flexWrap: "wrap"
										},
										children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
											style: {
												margin: 0,
												fontSize: 12,
												fontWeight: 700
											},
											children: "Fulfillment Status:"
										}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", {
											className: "form-select",
											style: {
												height: 36,
												width: "auto",
												fontSize: 13
											},
											value: ord.status,
											onChange: (e) => handleUpdateOrderStatus(ord.id, e.target.value),
											children: ORDER_STATUS_OPTIONS.map((st) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
												value: st,
												children: st
											}, st))
										})]
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "hz-btn hz-btn--secondary",
										style: {
											minHeight: 36,
											padding: "0 14px",
											fontSize: 12
										},
										disabled: syncingOrderId === ord.id,
										onClick: () => handleSyncPayment(ord.id),
										children: syncingOrderId === ord.id ? "Checking…" : "Sync Cashfree Payment"
									})]
								})
							]
						}, ord.id))
					})]
				}),
				tab === "chat" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "acc-card",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
						style: {
							fontSize: 20,
							fontWeight: 800,
							marginBottom: 16
						},
						children: "Real-Time Customer Chat Inbox"
					}), chatPhones.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "muted",
						children: "No customer messages yet. Messages sent via the storefront Chat widget appear here immediately."
					}) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						style: {
							display: "grid",
							gridTemplateColumns: "minmax(200px, 260px) minmax(0, 1fr)",
							gap: 16
						},
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							style: {
								borderRight: "1px solid var(--c2)",
								paddingRight: 12
							},
							children: chatPhones.map((c) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								onClick: () => setActivePhone(c.phone),
								style: {
									display: "block",
									width: "100%",
									textAlign: "left",
									padding: 10,
									borderRadius: 8,
									marginBottom: 6,
									background: activePhone === c.phone ? "var(--kz-yellow)" : "#fff",
									border: "1px solid var(--c2)"
								},
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("strong", {
									style: {
										display: "block",
										fontSize: 13
									},
									children: [
										c.name,
										" · +91 ",
										c.phone
									]
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", {
									className: "muted",
									style: {
										display: "block",
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap"
									},
									children: c.lastBody
								})]
							}, c.phone))
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							style: {
								minHeight: 240,
								maxHeight: 360,
								overflowY: "auto",
								border: "1px solid var(--c2)",
								borderRadius: 8,
								padding: 14,
								background: "#faf9f4",
								display: "flex",
								flexDirection: "column",
								gap: 8,
								marginBottom: 12
							},
							children: activeChatThread.map((m) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								style: {
									alignSelf: m.sender === "admin" ? "flex-end" : "flex-start",
									background: m.sender === "admin" ? "var(--kz-ink)" : "#fff",
									color: m.sender === "admin" ? "#fff" : "var(--kz-ink)",
									padding: "8px 12px",
									borderRadius: 12,
									maxWidth: "80%",
									fontSize: 13.5,
									border: m.sender === "admin" ? "none" : "1px solid var(--c2)"
								},
								children: m.body
							}, m.id))
						}), activePhone && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
							onSubmit: handleSendAdminReply,
							style: {
								display: "flex",
								gap: 10
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
								className: "form-control",
								placeholder: `Reply to +91 ${activePhone}…`,
								value: replyText,
								onChange: (e) => setReplyText(e.target.value)
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "submit",
								className: "hz-btn",
								disabled: sendingReply,
								children: "Send"
							})]
						})] })]
					})]
				}),
				tab === "products" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "acc-card",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							style: {
								display: "flex",
								justifyContent: "space-between",
								alignItems: "center",
								flexWrap: "wrap",
								gap: 12,
								marginBottom: 18
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h2", {
								style: {
									fontSize: 20,
									fontWeight: 800,
									marginBottom: 4
								},
								children: [
									"Live Storefront Catalog (",
									adminProducts.length,
									" products)"
								]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
								className: "muted",
								style: {
									margin: 0,
									fontSize: 13
								},
								children: "Changes sync instantly in real time across Home, Category, Product pages & Cashfree Checkout."
							})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
								type: "search",
								className: "form-control",
								style: { maxWidth: 280 },
								placeholder: "Search products or category…",
								value: prodSearch,
								onChange: (e) => {
									setProdSearch(e.target.value);
									setProdLimit(24);
								}
							})]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
							onSubmit: handleAddProduct,
							style: {
								background: "#faf9f4",
								border: "1px solid var(--c2)",
								borderRadius: 10,
								padding: 16,
								marginBottom: 20
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
									style: {
										display: "block",
										marginBottom: 12,
										fontSize: 14
									},
									children: "+ Add New Product Live"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "grid",
										gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
										gap: 10
									},
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
											className: "form-control",
											placeholder: "Product Title",
											required: true,
											value: newProdTitle,
											onChange: (e) => setNewProdTitle(e.target.value)
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", {
											className: "form-select",
											value: newProdCategory,
											onChange: (e) => setNewProdCategory(e.target.value),
											children: COLLECTIONS.map((c) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
												value: c.slug,
												children: c.label
											}, c.slug))
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
											type: "number",
											min: 1,
											className: "form-control",
											placeholder: "Price (₹)",
											required: true,
											value: newProdPrice,
											onChange: (e) => setNewProdPrice(e.target.value)
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
											type: "number",
											min: 1,
											className: "form-control",
											placeholder: "MRP (₹)",
											required: true,
											value: newProdMrp,
											onChange: (e) => setNewProdMrp(e.target.value)
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
											className: "form-control",
											placeholder: "Image URL (https://... or /assets/...)",
											required: true,
											value: newProdImage,
											onChange: (e) => setNewProdImage(e.target.value)
										})
									]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										flexWrap: "wrap",
										gap: 10,
										marginTop: 12
									},
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
										style: {
											display: "flex",
											alignItems: "center",
											gap: 8,
											margin: 0,
											fontSize: 13
										},
										children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
											type: "checkbox",
											checked: newProdOnHome,
											onChange: (e) => setNewProdOnHome(e.target.checked)
										}), "Show on Home Page"]
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "submit",
										className: "hz-btn",
										disabled: savingProdId === "__NEW__",
										children: savingProdId === "__NEW__" ? "Publishing…" : "Publish Product Live"
									})]
								})
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							style: {
								display: "flex",
								flexDirection: "column",
								gap: 10
							},
							children: filteredAdminProducts.slice(0, prodLimit).map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								style: {
									display: "flex",
									alignItems: "center",
									justifyContent: "space-between",
									flexWrap: "wrap",
									gap: 12,
									border: "1px solid var(--c2)",
									borderRadius: 8,
									padding: 10,
									background: p.hidden ? "#f8f5f0" : "#fff",
									opacity: p.hidden ? .65 : 1
								},
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										alignItems: "center",
										gap: 12,
										minWidth: 240,
										flex: "1 1 300px"
									},
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("img", {
										src: toThumbUrl(p.images[0] || ""),
										alt: p.title,
										width: 54,
										height: 54,
										loading: "lazy",
										decoding: "async",
										onError: (e) => {
											const img = e.currentTarget;
											const orig = p.images[0] || "";
											if (!img.dataset.fullTried && toThumbUrl(orig) !== orig) {
												img.dataset.fullTried = "1";
												img.src = orig;
												return;
											}
											if (!img.dataset.webpTried && /\.(jpe?g|png)$/i.test(orig)) {
												img.dataset.webpTried = "1";
												img.src = orig.replace(/\.(jpe?g|png)$/i, ".webp");
											}
										},
										style: {
											width: 54,
											height: 54,
											objectFit: "contain",
											borderRadius: 6,
											border: "1px solid var(--c2)",
											background: "#fff"
										}
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
										style: { minWidth: 0 },
										children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
											style: {
												display: "block",
												fontSize: 13.5,
												lineHeight: 1.3
											},
											children: p.title
										}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
											className: "muted",
											style: { fontSize: 12 },
											children: [
												p.categoryLabel,
												" · ",
												formatINR(p.price),
												" ",
												p.mrp > p.price ? `(MRP ${formatINR(p.mrp)})` : "",
												" · ",
												p.images.length,
												" photos"
											]
										})]
									})]
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										alignItems: "center",
										gap: 8,
										flexWrap: "wrap"
									},
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
											type: "button",
											className: "hz-btn hz-btn--secondary",
											style: {
												minHeight: 32,
												padding: "0 10px",
												fontSize: 12
											},
											disabled: savingProdId === p.id,
											onClick: () => handlePatchProduct(p.id, { onHome: !p.onHome }),
											children: p.onHome ? "Home: ON" : "Home: OFF"
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
											type: "button",
											className: "hz-btn hz-btn--secondary",
											style: {
												minHeight: 32,
												padding: "0 10px",
												fontSize: 12
											},
											disabled: savingProdId === p.id,
											onClick: () => handlePatchProduct(p.id, { hidden: !p.hidden }),
											children: p.hidden ? "Show Product" : "Hide"
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
											type: "button",
											className: "hz-btn hz-btn--secondary",
											style: {
												minHeight: 32,
												padding: "0 10px",
												fontSize: 12
											},
											onClick: () => navigate(`/product/${p.id}`),
											children: "View"
										})
									]
								})]
							}, p.id))
						}),
						filteredAdminProducts.length > prodLimit && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							style: {
								textAlign: "center",
								marginTop: 16
							},
							children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "hz-btn hz-btn--secondary",
								onClick: () => setProdLimit((l) => l + 36),
								children: [
									"Show more (",
									filteredAdminProducts.length - prodLimit,
									" remaining)"
								]
							})
						})
					]
				}),
				tab === "hostinger" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "acc-card",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							style: { marginBottom: 18 },
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
								style: {
									fontSize: 20,
									fontWeight: 800,
									marginBottom: 4
								},
								children: "Hostinger Full-Stack Export (Frontend + PHP Backend + MySQL)"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
								className: "muted",
								style: {
									margin: 0,
									fontSize: 13.5
								},
								children: "Download both files below to run the complete KidsZoon storefront, Cashfree checkout, real-time order updates, live customer chat, Facebook Pixel, and Owner Admin on your Hostinger web hosting."
							})]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							style: {
								display: "grid",
								gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
								gap: 14,
								marginBottom: 20
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								style: {
									border: "1px solid var(--c2)",
									borderRadius: 10,
									padding: 16,
									background: "#faf9f4"
								},
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
										style: {
											fontSize: 12,
											fontWeight: 700,
											opacity: .75
										},
										children: "STEP 1 FILE · PUBLIC_HTML"
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
										style: {
											display: "block",
											fontSize: 16,
											margin: "4px 0"
										},
										children: "kidszoon-hostinger.zip"
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
										className: "muted",
										style: {
											fontSize: 12.5,
											marginBottom: 12
										},
										children: [
											"Compiled storefront + PHP 8 API router (",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/index.php" }),
											") + Apache ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: ".htaccess" }),
											" rules.",
											" ",
											exportStatus.zipReady ? `(${(exportStatus.zipSizeBytes / 1048576).toFixed(2)} MB)` : "(Not built)"
										]
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "hz-btn",
										disabled: !exportStatus.zipReady || downloadingExport !== null,
										onClick: () => handleDownloadExport("zip", "kidszoon-hostinger.zip"),
										children: downloadingExport === "zip" ? "Downloading…" : "Download Website ZIP"
									})
								]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								style: {
									border: "1px solid var(--c2)",
									borderRadius: 10,
									padding: 16,
									background: "#faf9f4"
								},
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
										style: {
											fontSize: 12,
											fontWeight: 700,
											opacity: .75
										},
										children: "STEP 2 FILE · PHPMYADMIN"
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
										style: {
											display: "block",
											fontSize: 16,
											margin: "4px 0"
										},
										children: "kidszoon_database.sql"
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
										className: "muted",
										style: {
											fontSize: 12.5,
											marginBottom: 12
										},
										children: [
											"MySQL tables (",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "store_settings" }),
											", ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "products" }),
											", ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "orders" }),
											", ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "chat_messages" }),
											") + full catalog seeded.",
											" ",
											exportStatus.sqlReady ? `(${(exportStatus.sqlSizeBytes / 1024).toFixed(1)} KB)` : "(Not built)"
										]
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "hz-btn",
										disabled: !exportStatus.sqlReady || downloadingExport !== null,
										onClick: () => handleDownloadExport("sql", "kidszoon_database.sql"),
										children: downloadingExport === "sql" ? "Downloading…" : "Download MySQL SQL"
									})
								]
							})]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
							onSubmit: handleBuildReadyZip,
							style: {
								border: "1px solid var(--c2)",
								borderRadius: 10,
								padding: 18,
								background: "#faf9f4",
								marginBottom: 20
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
									style: {
										display: "block",
										fontSize: 16,
										marginBottom: 4
									},
									children: "Zero-Edit Drag & Drop Builder (Recommended)"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
									className: "muted",
									style: {
										fontSize: 13,
										marginBottom: 14
									},
									children: [
										"Enter your Hostinger MySQL details below to download ",
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon-hostinger-ready.zip" }),
										" with ",
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/config.php" }),
										" already configured inside — just drag & drop into Hostinger ",
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/" }),
										" and Extract!"
									]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									style: {
										display: "grid",
										gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
										gap: 12,
										marginBottom: 14
									},
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											style: { margin: 0 },
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "hxUrl",
												children: "Hostinger Website URL"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "hxUrl",
												type: "url",
												className: "form-control",
												placeholder: "https://yourdomain.com",
												value: hxUrl,
												onChange: (e) => setHxUrl(e.target.value)
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											style: { margin: 0 },
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "hxDbName",
												children: "MySQL Database Name *"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "hxDbName",
												type: "text",
												className: "form-control",
												placeholder: "u123456789_kidszoon",
												required: true,
												value: hxDbName,
												onChange: (e) => setHxDbName(e.target.value)
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											style: { margin: 0 },
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "hxDbUser",
												children: "MySQL Username *"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "hxDbUser",
												type: "text",
												className: "form-control",
												placeholder: "u123456789_admin",
												required: true,
												value: hxDbUser,
												onChange: (e) => setHxDbUser(e.target.value)
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											style: { margin: 0 },
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "hxDbPass",
												children: "MySQL Password *"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "hxDbPass",
												type: "password",
												className: "form-control",
												placeholder: "Database password",
												required: true,
												value: hxDbPass,
												onChange: (e) => setHxDbPass(e.target.value)
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											style: { margin: 0 },
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "hxCfAppId",
												children: "Cashfree App ID (Optional)"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "hxCfAppId",
												type: "text",
												className: "form-control",
												placeholder: cfSettings.appId || "Uses saved Cashfree App ID",
												value: hxCfAppId,
												onChange: (e) => setHxCfAppId(e.target.value)
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											style: { margin: 0 },
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "hxCfSecret",
												children: "Cashfree Secret Key (Optional)"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "hxCfSecret",
												type: "password",
												className: "form-control",
												placeholder: cfSettings.hasSecretKey ? "Leave blank to use saved Secret" : "cfsk_ma_prod_...",
												value: hxCfSecret,
												onChange: (e) => setHxCfSecret(e.target.value)
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
											className: "hz-field",
											style: { margin: 0 },
											children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
												className: "form-label",
												htmlFor: "hxPixelId",
												children: "Facebook Pixel ID (Optional)"
											}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
												id: "hxPixelId",
												type: "text",
												inputMode: "numeric",
												className: "form-control",
												placeholder: pixelSettings.pixelId || "Uses saved Pixel ID",
												value: hxPixelId,
												onChange: (e) => setHxPixelId(e.target.value.replace(/[^\d]/g, ""))
											})]
										})
									]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
									type: "submit",
									className: "hz-btn",
									disabled: !exportStatus.zipReady || downloadingExport !== null,
									children: downloadingExport === "custom" ? "Building Ready ZIP…" : "Build & Download Ready-to-Drop ZIP"
								})
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							style: {
								border: "1px solid var(--c2)",
								borderRadius: 10,
								padding: 16,
								background: "#fff",
								fontSize: 13.5,
								lineHeight: 1.65
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", {
									style: {
										display: "block",
										fontSize: 15,
										marginBottom: 8
									},
									children: "Hostinger Drag & Drop Steps (5 Minutes)"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("ol", {
									style: {
										margin: 0,
										paddingLeft: 20
									},
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Hostinger hPanel → Databases → Management:" }), " Create a new MySQL database, username, and password."] }),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Open phpMyAdmin:" }),
											" Select your new database → click ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("em", { children: "Import" }),
											" → upload ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon_database.sql" }),
											" → click ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("em", { children: "Go" }),
											"."
										] }),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
											/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("strong", { children: [
												"File Manager → ",
												/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/" }),
												":"
											] }),
											" Upload ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon-hostinger.zip" }),
											" and extract it directly inside ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/" }),
											" (ensure ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: ".htaccess" }),
											", ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "index.html" }),
											", and ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/" }),
											" sit at root)."
										] }),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
											/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("strong", { children: [
												"Configure ",
												/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/api/config.php" }),
												":"
											] }),
											" Rename ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/config.example.php" }),
											" to ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/config.php" }),
											" and enter your Hostinger MySQL credentials, domain ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "APP_URL" }),
											", random ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "APP_ENC_KEY" }),
											", and Cashfree Production keys."
										] }),
										/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Firebase Auth:" }),
											" Add your Hostinger domain to Firebase Console → Authentication → Settings → Authorized domains so Google Sign-In for ",
											/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "/admin" }),
											" works on your custom domain."
										] })
									]
								}),
								exportStatus.readmeReady && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									style: { marginTop: 12 },
									children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "hz-btn hz-btn--secondary",
										style: {
											minHeight: 34,
											padding: "0 14px",
											fontSize: 12
										},
										disabled: downloadingExport !== null,
										onClick: () => handleDownloadExport("readme", "README_HOSTINGER.txt"),
										children: downloadingExport === "readme" ? "Downloading…" : "Download Setup Guide (TXT)"
									})
								})
							]
						})
					]
				})
			]
		})
	});
};
export { AdminPage };
