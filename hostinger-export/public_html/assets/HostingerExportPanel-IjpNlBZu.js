import { _ as require_react, n as require_jsx_runtime, v as __toESM } from "./index-3MAwYr28.js";
// src/components/HostingerExportPanel.tsx
var import_react = /* @__PURE__ */ __toESM(require_react(), 1);
var import_jsx_runtime = require_jsx_runtime();
function triggerNativeDownload(url, filename) {
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.rel = "noopener";
	document.body.appendChild(a);
	a.click();
	a.remove();
}
var HostingerExportPanel = ({ adminToken, defaultCashfreeAppId = "", defaultCashfreeEnv = "production", defaultHasSecret = false, defaultPixelId = "", showToast }) => {
	const [exportStatus, setExportStatus] = (0, import_react.useState)({
		zipReady: false,
		zipSizeBytes: 0,
		sqlReady: false,
		sqlSizeBytes: 0,
		readmeReady: false
	});
	const [exportError, setExportError] = (0, import_react.useState)(null);
	const [buildingExports, setBuildingExports] = (0, import_react.useState)(false);
	const [downloadingExport, setDownloadingExport] = (0, import_react.useState)(null);
	const [readyZipResult, setReadyZipResult] = (0, import_react.useState)(null);
	const [hxUrl, setHxUrl] = (0, import_react.useState)("");
	const [hxDbName, setHxDbName] = (0, import_react.useState)("");
	const [hxDbUser, setHxDbUser] = (0, import_react.useState)("");
	const [hxDbPass, setHxDbPass] = (0, import_react.useState)("");
	const [hxCfAppId, setHxCfAppId] = (0, import_react.useState)("");
	const [hxCfSecret, setHxCfSecret] = (0, import_react.useState)("");
	const [hxCfEnv, setHxCfEnv] = (0, import_react.useState)(defaultCashfreeEnv);
	const [hxPixelId, setHxPixelId] = (0, import_react.useState)("");
	const [hxAdminPass, setHxAdminPass] = (0, import_react.useState)("");
	(0, import_react.useEffect)(() => {
		setHxCfEnv(defaultCashfreeEnv);
	}, [defaultCashfreeEnv]);
	const loadExportStatus = (0, import_react.useCallback)(async () => {
		try {
			const resp = await fetch("/api/admin/export/status");
			const data = await resp.json().catch(() => ({}));
			if (!resp.ok) {
				setExportError(data.error || `Could not check Hostinger export files (HTTP ${resp.status}).`);
				return;
			}
			setExportStatus(data);
			setExportError(null);
		} catch {
			setExportError("Could not connect to export server.");
		}
	}, []);
	(0, import_react.useEffect)(() => {
		loadExportStatus();
	}, [loadExportStatus]);
	const handleRebuildExports = async (autoKind, autoFilename) => {
		setBuildingExports(true);
		setExportError(null);
		try {
			const resp = await fetch("/api/admin/export/build", { method: "POST" });
			const data = await resp.json().catch(() => ({}));
			if (!resp.ok) {
				const msg = data.error || `Could not build Hostinger export (HTTP ${resp.status}).`;
				setExportError(msg);
				showToast(msg);
				return;
			}
			setExportStatus(data);
			setExportError(null);
			showToast("Hostinger ZIP & SQL files are ready to download!");
			if (autoKind && autoFilename) triggerNativeDownload(data.downloadUrls?.[autoKind] || `/api/admin/export/${autoKind}`, autoFilename);
		} catch {
			setExportError("Network error building Hostinger export.");
			showToast("Network error building Hostinger export");
		} finally {
			setBuildingExports(false);
		}
	};
	const handleDownloadExport = async (kind, filename) => {
		const directUrl = exportStatus.downloadUrls?.[kind] || `/api/admin/export/${kind}`;
		if (exportStatus[`${kind}Ready`]) {
			triggerNativeDownload(directUrl, filename);
			showToast(`Starting ${filename} download…`);
			return;
		}
		setDownloadingExport(kind);
		try {
			await handleRebuildExports(kind, filename);
		} finally {
			setDownloadingExport(null);
		}
	};
	const handleBuildReadyZip = async (e) => {
		e.preventDefault();
		setDownloadingExport("custom");
		setReadyZipResult(null);
		setExportError(null);
		try {
			const headers = { "Content-Type": "application/json" };
			if (adminToken) {
				headers.Authorization = `Bearer ${adminToken}`;
				headers["X-Admin-Token"] = adminToken;
			}
			const resp = await fetch("/api/admin/export/custom-zip?mode=ticket", {
				method: "POST",
				headers,
				body: JSON.stringify({
					mode: "ticket",
					appUrl: hxUrl.trim(),
					dbName: hxDbName.trim(),
					dbUser: hxDbUser.trim(),
					dbPass: hxDbPass,
					cashfreeAppId: hxCfAppId.trim() || defaultCashfreeAppId,
					cashfreeSecretKey: hxCfSecret.trim(),
					cashfreeEnv: hxCfEnv,
					facebookPixelId: hxPixelId.trim() || defaultPixelId,
					adminPassword: hxAdminPass
				})
			});
			const data = await resp.json().catch(() => ({}));
			if (!resp.ok || !data.downloadUrl) {
				const errMsg = data.error || "Could not generate ready ZIP";
				setExportError(errMsg);
				showToast(errMsg);
				return;
			}
			setReadyZipResult({
				downloadUrl: data.downloadUrl,
				sizeBytes: Number(data.sizeBytes || 0)
			});
			triggerNativeDownload(data.downloadUrl, "kidszoon-hostinger-ready.zip");
			showToast("Ready-to-drop kidszoon-hostinger-ready.zip generated!");
		} catch {
			showToast("Failed to build Hostinger ready ZIP");
		} finally {
			setDownloadingExport(null);
		}
	};
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "acc-card",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					justifyContent: "space-between",
					alignItems: "flex-start",
					flexWrap: "wrap",
					gap: 12,
					marginBottom: 18
				},
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					style: { maxWidth: 720 },
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
						style: {
							fontSize: 20,
							fontWeight: 800,
							marginBottom: 4
						},
						children: "Hostinger Full-Stack Export (Frontend + PHP Backend + MySQL)"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "muted",
						style: {
							margin: 0,
							fontSize: 13.5
						},
						children: [
							"Direct download without login — upload ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon-hostinger.zip" }),
							" into Hostinger",
							" ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/" }),
							" and import ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon_database.sql" }),
							" in phpMyAdmin."
						]
					})]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					className: "hz-btn hz-btn--secondary",
					style: {
						minHeight: 36,
						padding: "0 14px",
						fontSize: 12
					},
					disabled: buildingExports,
					onClick: () => handleRebuildExports(),
					children: buildingExports ? "Building Export…" : "Rebuild Fresh ZIP + SQL"
				})]
			}),
			exportError && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "kzx-msg error",
				style: {
					marginBottom: 16,
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexWrap: "wrap",
					gap: 10
				},
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: exportError }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					className: "hz-btn hz-btn--secondary",
					style: {
						minHeight: 34,
						padding: "0 14px",
						fontSize: 12
					},
					onClick: () => loadExportStatus(),
					children: "Refresh Status"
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
								exportStatus.zipReady ? `(${(exportStatus.zipSizeBytes / 1048576).toFixed(2)} MB · Ready)` : "(Click below to build & download)"
							]
						}),
						exportStatus.zipReady ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", {
							className: "hz-btn",
							href: exportStatus.downloadUrls?.zip || "/api/admin/export/zip",
							download: "kidszoon-hostinger.zip",
							style: { textDecoration: "none" },
							onClick: () => showToast("Downloading kidszoon-hostinger.zip…"),
							children: "Download Website ZIP"
						}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "hz-btn",
							disabled: buildingExports || downloadingExport !== null,
							onClick: () => handleDownloadExport("zip", "kidszoon-hostinger.zip"),
							children: buildingExports || downloadingExport === "zip" ? "Building ZIP…" : "Build & Download Website ZIP"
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
								exportStatus.sqlReady ? `(${(exportStatus.sqlSizeBytes / 1024).toFixed(1)} KB · Ready)` : "(Click below to build & download)"
							]
						}),
						exportStatus.sqlReady ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", {
							className: "hz-btn",
							href: exportStatus.downloadUrls?.sql || "/api/admin/export/sql",
							download: "kidszoon_database.sql",
							style: { textDecoration: "none" },
							onClick: () => showToast("Downloading kidszoon_database.sql…"),
							children: "Download MySQL SQL"
						}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "hz-btn",
							disabled: buildingExports || downloadingExport !== null,
							onClick: () => handleDownloadExport("sql", "kidszoon_database.sql"),
							children: buildingExports || downloadingExport === "sql" ? "Building SQL…" : "Build & Download MySQL SQL"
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
							"Enter your Hostinger MySQL & Cashfree details below to download",
							" ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon-hostinger-ready.zip" }),
							" with ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/config.php" }),
							" already configured inside — just drag & drop into Hostinger",
							" ",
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
									placeholder: defaultCashfreeAppId || "Cashfree Public Key / App ID",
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
									placeholder: defaultHasSecret && adminToken ? "Leave blank to use saved Secret" : "cfsk_ma_prod_...",
									value: hxCfSecret,
									onChange: (e) => setHxCfSecret(e.target.value)
								})]
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								className: "hz-field",
								style: { margin: 0 },
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
									className: "form-label",
									htmlFor: "hxCfEnv",
									children: "Cashfree Environment"
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", {
									id: "hxCfEnv",
									className: "form-select",
									value: hxCfEnv,
									onChange: (e) => setHxCfEnv(e.target.value === "sandbox" ? "sandbox" : "production"),
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
										value: "production",
										children: "Production"
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
										value: "sandbox",
										children: "Sandbox"
									})]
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
									placeholder: defaultPixelId || "e.g. 1146580841571722",
									value: hxPixelId,
									onChange: (e) => setHxPixelId(e.target.value.replace(/[^\d]/g, ""))
								})]
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								className: "hz-field",
								style: { margin: 0 },
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
									className: "form-label",
									htmlFor: "hxAdminPass",
									children: "Owner /admin Password (Recommended)"
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
									id: "hxAdminPass",
									type: "password",
									minLength: 6,
									className: "form-control",
									placeholder: "Min 6 chars — opens /admin directly on Hostinger",
									value: hxAdminPass,
									onChange: (e) => setHxAdminPass(e.target.value)
								})]
							})
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "submit",
						className: "hz-btn",
						disabled: downloadingExport === "custom" || buildingExports,
						children: downloadingExport === "custom" ? "Building Ready ZIP…" : "Build & Download Ready-to-Drop ZIP"
					}),
					readyZipResult && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "kzx-msg info",
						style: {
							marginTop: 14,
							display: "flex",
							justifyContent: "space-between",
							alignItems: "center",
							flexWrap: "wrap",
							gap: 10
						},
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
							"Ready ZIP built (",
							readyZipResult.sizeBytes > 0 ? `${(readyZipResult.sizeBytes / 1048576).toFixed(2)} MB` : "Ready",
							"). If download did not start automatically, click here:"
						] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", {
							className: "hz-btn",
							href: readyZipResult.downloadUrl,
							download: "kidszoon-hostinger-ready.zip",
							style: {
								textDecoration: "none",
								minHeight: 36,
								padding: "0 16px",
								fontSize: 13
							},
							children: "Download kidszoon-hostinger-ready.zip"
						})]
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
								" (or ",
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon-hostinger-ready.zip" }),
								") and extract it directly inside ",
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/" }),
								"."
							] }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("strong", { children: [
									"Configure ",
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/api/config.php" }),
									":"
								] }),
								" If you used the standard ZIP, rename ",
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/config.example.php" }),
								" to ",
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/config.php" }),
								" and enter your MySQL & Cashfree keys. (Skipped automatically if you used the Ready-to-Drop Builder!)"
							] }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Firebase Auth:" }),
								" Add your Hostinger domain to Firebase Console → Authentication → Settings → Authorized domains so Google Sign-In for ",
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "/admin" }),
								" works on your custom domain."
							] })
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						style: {
							marginTop: 12,
							padding: "10px 12px",
							borderRadius: 8,
							background: "#fff8e1",
							border: "1px solid #f0d78c",
							fontSize: 12.5
						},
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Seeing “Coming soon” or blank page after connecting GitHub to Hostinger?" }),
							" ",
							"Hostinger Single Web Hosting (PHP) does not run ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "npm run build" }),
							" on raw GitHub code, and keeps a placeholder",
							" ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "default.php" }),
							" inside ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/" }),
							". Delete ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "default.php" }),
							", create a MySQL database where Hostinger says",
							" ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "Database: None" }),
							", import ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon_database.sql" }),
							" in phpMyAdmin, and either extract",
							" ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "kidszoon-hostinger-ready.zip" }),
							" directly in ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "public_html/" }),
							" (recommended) or deploy the updated GitHub repo containing",
							" ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: ".htaccess" }),
							" and ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "hostinger-export/" }),
							" + add ",
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "api/config.php" }),
							"."
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						style: { marginTop: 12 },
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", {
							className: "hz-btn hz-btn--secondary",
							style: {
								minHeight: 34,
								padding: "0 14px",
								fontSize: 12,
								textDecoration: "none"
							},
							href: exportStatus.downloadUrls?.readme || "/api/admin/export/readme",
							download: "README_HOSTINGER.txt",
							children: "Download Setup Guide (TXT)"
						})
					})
				]
			})
		]
	});
};
export { HostingerExportPanel as t };
