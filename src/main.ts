import * as http from "node:http";
import * as https from "node:https";
import { type Editor, Notice, Plugin } from "obsidian";
import YahooFinance from "yahoo-finance2";
import { InsertLinkModal } from "./modal";

// Custom fetch implementation using Node.js https module to bypass CORS
function nodeFetch(url: string, options: RequestInit = {}): Promise<Response> {
	return new Promise((resolve, reject) => {
		const parsedUrl = new URL(url);
		const isHttps = parsedUrl.protocol === "https:";
		const httpModule = isHttps ? https : http;

		const requestOptions: https.RequestOptions = {
			hostname: parsedUrl.hostname,
			port: parsedUrl.port || (isHttps ? 443 : 80),
			path: parsedUrl.pathname + parsedUrl.search,
			method: options.method || "GET",
			headers: (options.headers as Record<string, string>) || {},
		};

		const req = httpModule.request(
			requestOptions,
			(res: http.IncomingMessage) => {
				const chunks: Buffer[] = [];

				res.on("data", (chunk: Buffer) => chunks.push(chunk));
				res.on("end", () => {
					const body = Buffer.concat(chunks).toString("utf-8");

					// Create a Response-like object
					const response = {
						ok: res.statusCode
							? res.statusCode >= 200 && res.statusCode < 300
							: false,
						status: res.statusCode || 0,
						statusText: res.statusMessage || "",
						headers: {
							get: (name: string) => {
								const value = res.headers[name.toLowerCase()];
								return Array.isArray(value) ? value[0] : value || null;
							},
							getSetCookie: () => {
								const cookies = res.headers["set-cookie"];
								return cookies || [];
							},
						},
						text: async () => body,
						json: async () => JSON.parse(body),
					};

					resolve(response as unknown as Response);
				});
			},
		);

		req.on("error", reject);

		if (options.body) {
			req.write(options.body);
		}

		req.end();
	});
}

const yahooFinance = new YahooFinance({
	suppressNotices: ["yahooSurvey"],
	fetch: nodeFetch as unknown as typeof fetch,
});
export default class StockInfoPlugin extends Plugin {
	async onload() {
		console.log("reloaded");

		// Add command to Obsidian quick tasks

		this.addCommand({
			id: "insert-stock-info",
			name: "Insert stock info",
			editorCallback: (editor: Editor) => {
				// get selected text
				const selectedText = editor.getSelection();

				// onSubmit of the form
				const onSubmit = async (ticker: string) => {
					// helper function: format a long number into millions or billions
					const formatLongNumber = (n: number) => {
						if (n < 1e9) return `${+(n / 1e6).toFixed(3)}M`;
						if (n >= 1e9 && n < 1e12) return `${+(n / 1e9).toFixed(3)}B`;
						if (n >= 1e12) return `${+(n / 1e12).toFixed(1)}T`;
					};

					// helper function: log error
					const logError = (msg: string) => {
						console.error("Error occurred:", msg);
						new Notice("Error: couldn't retrieve stock information", 15000);
					};

					// function to call current stock prices using yahoo-finance2
					async function callCurrentPrices(ticker: string) {
						try {
							return await yahooFinance.quote(ticker);
						} catch (e) {
							console.error("An error occurred:", e);
							new Notice("Error: couldn't retrieve stock information", 15000);
							return null;
						}
					}

					// await the results of the async call
					const quote = await callCurrentPrices(ticker);

					// check the API sent back something
					if (quote) {
						// create object to store stock return values
						const stock: { [key: string]: number | string | null } = {};

						// Extract data from yahoo-finance2 response
						stock.name = quote.shortName ?? quote.longName ?? null;
						stock.currency = quote.currency ?? null;
						stock.bid = quote.bid ?? null;
						stock.ask = quote.ask ?? null;
						stock.marketCap = quote.marketCap ?? null;
						stock.previousClose = quote.regularMarketPreviousClose ?? null;
						stock.volume = quote.regularMarketVolume ?? null;
						stock.fiftytwo_high = quote.fiftyTwoWeekHigh ?? null;
						stock.fiftytwo_low = quote.fiftyTwoWeekLow ?? null;
						stock.dayRange_high = quote.regularMarketDayHigh ?? null;
						stock.dayRange_low = quote.regularMarketDayLow ?? null;
						stock.updated = quote.regularMarketTime ?? null;

						// BUILD OUTPUT
						let output = `> [!info]- ${ticker} `;
						if (stock.bid && stock.ask)
							output +=
								"(Bid: " +
								stock.bid +
								", Ask: " +
								stock.ask +
								", Spread: " +
								(
									(((stock.ask as number) - (stock.bid as number)) /
										(stock.ask as number)) *
									100
								).toFixed(3) +
								"%)";
						else if (stock.previousClose)
							output += `(Previous close: ${stock.previousClose})`;

						if (stock.name) output += `\n> **Name:** ${stock.name}`;
						if (stock.currency) output += `\n> **Currency:** ${stock.currency}`;
						if (stock.volume)
							output +=
								"\n> **Volume:** " +
								(stock.volume as number).toLocaleString("en-US");
						if (stock.currency && stock.marketCap)
							output +=
								"\n> **Market cap:** " +
								formatLongNumber(stock.marketCap as number);
						if (stock.bid && stock.ask && stock.previousClose)
							output += `\n> **Previous close:** ${stock.previousClose}`;
						if (stock.dayRange_low && stock.dayRange_high)
							output +=
								"\n> **Day range:** " +
								stock.dayRange_low +
								" – " +
								stock.dayRange_high;
						if (stock.fiftytwo_low && stock.fiftytwo_high)
							output +=
								"\n> **52W range:** " +
								stock.fiftytwo_low +
								" – " +
								stock.fiftytwo_high;
						if (stock.updated)
							output +=
								"\n>\n><small>*" +
								new Date(stock.updated as string | number) +
								"*</small>";

						editor.replaceSelection(`${output}\n\n`);
					} else {
						// API call returned null
						logError("API did not respond");
					}
				};

				new InsertLinkModal(this.app, selectedText, onSubmit).open();
			},
		});
	}
}
