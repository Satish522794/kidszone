import { _ as require_react, n as require_jsx_runtime, t as useStore } from "./index-DOugcV7R.js";
import { t as HostingerExportPanel } from "./HostingerExportPanel-CmzvNdNI.js";
require_react();
var import_jsx_runtime = require_jsx_runtime();
var HostingerExportPage = () => {
	const { adminToken, navigate, showToast } = useStore();
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("main", {
		id: "main",
		style: {
			background: "var(--kz-paper)",
			minHeight: "76vh",
			padding: "32px 0 72px"
		},
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "page-width",
			style: { maxWidth: 1080 },
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexWrap: "wrap",
					gap: 14,
					marginBottom: 20,
					paddingBottom: 16,
					borderBottom: "1px solid var(--c2)"
				},
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
					className: "h3",
					style: { margin: 0 },
					children: "Hostinger Download Center"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "muted",
					style: {
						margin: "4px 0 0",
						fontSize: 13
					},
					children: "Download complete Hostinger ZIP + MySQL database directly without Firebase sign-in."
				})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					style: {
						display: "flex",
						gap: 10,
						flexWrap: "wrap"
					},
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "hz-btn hz-btn--secondary",
						onClick: () => navigate("/admin"),
						children: "Owner Admin Sign In"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "hz-btn",
						onClick: () => navigate("/"),
						children: "View Storefront"
					})]
				})]
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(HostingerExportPanel, {
				adminToken,
				showToast
			})]
		})
	});
};
export { HostingerExportPage };
