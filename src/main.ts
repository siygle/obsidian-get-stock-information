import * as http from "node:http";
import * as https from "node:https";
import { type Editor, Notice, Plugin } from "obsidian";
import { InsertLinkModal } from "./modal";

interface YahooQuoteResult {
	shortName?: string;
	longName?: string;
	currency?: string;
	bid?: number;
	ask?: number;
	marketCap?: number;
	regularMarketPreviousClose?: number;
	regularMarketVolume?: number;
	fiftyTwoWeekHigh?: number;
	fiftyTwoWeekLow?: number;
	regularMarketDayHigh?: number;
	regularMarketDayLow?: number;
	regularMarketTime?: number;
}

// Simple HTTP request helper using Node.js https module
function httpsRequest(
	url: string,
	options: {
		method?: string;
		headers?: Record<string, string>;
		body?: string;
	} = {},
): Promise<{
	status: number;
	headers: http.IncomingHttpHeaders;
	body: string;
}> {
	return new Promise((resolve, reject) => {
		const parsedUrl = new URL(url);
		const isHttps = parsedUrl.protocol === "https:";
		const httpModule = isHttps ? https : http;

		const requestOptions: https.RequestOptions = {
			hostname: parsedUrl.hostname,
			port: parsedUrl.port || (isHttps ? 443 : 80),
			path: parsedUrl.pathname + parsedUrl.search,
			method: options.method || "GET",
			headers: {
				"User-Agent":
					"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
				Accept: "*/*",
				...options.headers,
			},
		};

		const req = httpModule.request(
			requestOptions,
			(res: http.IncomingMessage) => {
				const chunks: Buffer[] = [];

				res.on("data", (chunk: Buffer) => chunks.push(chunk));
				res.on("end", () => {
					const body = Buffer.concat(chunks).toString("utf-8");
					resolve({
						status: res.statusCode || 0,
						headers: res.headers,
						body,
					});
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

// Yahoo Finance authentication state
let cachedCrumb: string | null = null;
let cachedCookies: string | null = null;

async function getYahooCrumbAndCookies(): Promise<{
	crumb: string;
	cookies: string;
} | null> {
	if (cachedCrumb && cachedCookies) {
		return { crumb: cachedCrumb, cookies: cachedCookies };
	}

	try {
		// Step 1: Visit Yahoo Finance to get cookies
		const initialResponse = await httpsRequest(
			"https://finance.yahoo.com/quote/AAPL",
			{
				headers: {
					Accept: "text/html,application/xhtml+xml,application/xml",
				},
			},
		);

		// Extract cookies from response headers
		const setCookieHeader = initialResponse.headers["set-cookie"];
		let cookies = "";
		if (setCookieHeader) {
			const cookieArray = Array.isArray(setCookieHeader)
				? setCookieHeader
				: [setCookieHeader];
			cookies = cookieArray.map((c) => c.split(";")[0]).join("; ");
		}

		if (!cookies) {
			console.error("No cookies received from Yahoo");
			return null;
		}

		// Step 2: Get crumb using the cookies
		const crumbResponse = await httpsRequest(
			"https://query1.finance.yahoo.com/v1/test/getcrumb",
			{
				headers: {
					Cookie: cookies,
					Origin: "https://finance.yahoo.com",
					Referer: "https://finance.yahoo.com/quote/AAPL",
				},
			},
		);

		const crumb = crumbResponse.body;
		if (!crumb || crumbResponse.status !== 200) {
			console.error("No crumb received from Yahoo");
			return null;
		}

		// Cache the values
		cachedCrumb = crumb;
		cachedCookies = cookies;

		return { crumb, cookies };
	} catch (e) {
		console.error("Failed to get Yahoo auth:", e);
		return null;
	}
}

// Clear cached auth (useful if requests start failing)
function clearYahooAuth() {
	cachedCrumb = null;
	cachedCookies = null;
}

async function getQuote(ticker: string): Promise<YahooQuoteResult | null> {
	try {
		// Get authentication credentials
		const auth = await getYahooCrumbAndCookies();
		if (!auth) {
			console.error("Failed to get Yahoo authentication");
			return null;
		}

		const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(ticker)}&crumb=${encodeURIComponent(auth.crumb)}`;
		const response = await httpsRequest(url, {
			headers: {
				Accept: "application/json",
				Cookie: auth.cookies,
				Origin: "https://finance.yahoo.com",
				Referer: "https://finance.yahoo.com",
			},
		});

		if (response.status !== 200) {
			console.error("Yahoo API error:", response.status);
			// Clear auth cache on error in case credentials expired
			clearYahooAuth();
			return null;
		}

		const data = JSON.parse(response.body);
		if (data?.quoteResponse?.result?.[0]) {
			return data.quoteResponse.result[0] as YahooQuoteResult;
		}

		// If we get an auth error, clear cache
		if (data?.quoteResponse?.error) {
			console.error("Yahoo API error:", data.quoteResponse.error);
			clearYahooAuth();
		}

		return null;
	} catch (e) {
		console.error("An error occurred:", e);
		clearYahooAuth();
		return null;
	}
}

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

					// await the results of the async call
					const quote = await getQuote(ticker);

					// check the API sent back something
					if (quote) {
						// create object to store stock return values
						const stock: { [key: string]: number | string | null } = {};

						// Extract data from response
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
								new Date((stock.updated as number) * 1000) +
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
