import { Editor, Plugin, Notice, requestUrl } from "obsidian";
import { InsertLinkModal } from "./modal";

interface YahooQuoteResult {
	shortName?: string;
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

interface YahooQuoteResponse {
	quoteResponse?: {
		result?: YahooQuoteResult[];
		error?: string | null;
	};
}

// Cache for crumb and cookies
let cachedCrumb: string | null = null;
let cachedCookies: string | null = null;

async function getCrumbAndCookies(): Promise<{ crumb: string; cookies: string } | null> {
	if (cachedCrumb && cachedCookies) {
		return { crumb: cachedCrumb, cookies: cachedCookies };
	}

	try {
		// Step 1: Get cookies from Yahoo Finance page
		const initResponse = await requestUrl({
			url: "https://finance.yahoo.com/quote/AAPL",
			headers: {
				"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
				"Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
			},
		});

		// Extract cookies from response headers
		const setCookieHeader = initResponse.headers["set-cookie"] || initResponse.headers["Set-Cookie"];
		let cookies = "";
		if (setCookieHeader) {
			if (Array.isArray(setCookieHeader)) {
				cookies = setCookieHeader.map((c: string) => c.split(";")[0]).join("; ");
			} else {
				cookies = setCookieHeader.split(";")[0];
			}
		}

		// Step 2: Get crumb using the cookies
		const crumbResponse = await requestUrl({
			url: "https://query1.finance.yahoo.com/v1/test/getcrumb",
			headers: {
				"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
				"Cookie": cookies,
			},
		});

		const crumb = crumbResponse.text;
		if (crumb && crumb.length > 0) {
			cachedCrumb = crumb;
			cachedCookies = cookies;
			return { crumb, cookies };
		}
		return null;
	} catch (e) {
		console.error("Failed to get crumb and cookies:", e);
		return null;
	}
}

async function fetchStockQuote(symbol: string): Promise<YahooQuoteResult | null> {
	try {
		const auth = await getCrumbAndCookies();
		if (!auth) {
			console.error("Failed to authenticate with Yahoo Finance");
			return null;
		}

		const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbol)}&crumb=${encodeURIComponent(auth.crumb)}`;
		const response = await requestUrl({
			url,
			headers: {
				"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
				"Cookie": auth.cookies,
			},
		});

		const data = response.json as YahooQuoteResponse;
		if (data.quoteResponse?.result && data.quoteResponse.result.length > 0) {
			return data.quoteResponse.result[0];
		}
		return null;
	} catch (e) {
		console.error("Failed to fetch stock quote:", e);
		// Clear cache on error to force re-authentication
		cachedCrumb = null;
		cachedCookies = null;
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
						if (n < 1e9) return +(n / 1e6).toFixed(3) + "M";
						if (n >= 1e9 && n < 1e12)
							return +(n / 1e9).toFixed(3) + "B";
						if (n >= 1e12) return +(n / 1e12).toFixed(1) + "T";
					};

					// helper function: log error
					const logError = (msg: string) => {
						console.error("Error occurred:", msg);
						new Notice(
							"Error: couldn't retrieve stock information",
							15000,
						);
					};

					// await the stock quote
					const quoteResult = await fetchStockQuote(ticker);

					// create object to store stock return values
					const stock: { [key: string]: number | string | null } = {};

					// check the API sent back something
					if (quoteResult) {
						// Map Yahoo Finance API response to stock object
						stock["name"] = quoteResult.shortName ?? null;
						stock["currency"] = quoteResult.currency ?? null;
						stock["bid"] = quoteResult.bid ?? null;
						stock["ask"] = quoteResult.ask ?? null;
						stock["marketCap"] = quoteResult.marketCap ?? null;
						stock["previousClose"] = quoteResult.regularMarketPreviousClose ?? null;
						stock["volume"] = quoteResult.regularMarketVolume ?? null;
						stock["fiftytwo_high"] = quoteResult.fiftyTwoWeekHigh ?? null;
						stock["fiftytwo_low"] = quoteResult.fiftyTwoWeekLow ?? null;
						stock["dayRange_high"] = quoteResult.regularMarketDayHigh ?? null;
						stock["dayRange_low"] = quoteResult.regularMarketDayLow ?? null;
						stock["updated"] = quoteResult.regularMarketTime
							? quoteResult.regularMarketTime * 1000
							: null; // Convert to milliseconds

						// BUILD OUTPUT
						let output = "> [!info]- " + ticker + " ";
						if (stock.bid && stock.ask)
							output +=
								"(Bid: " +
								stock.bid +
								", Ask: " +
								stock.ask +
								", Spread: " +
								(
									((stock.ask - stock.bid) / stock.ask) *
									100
								).toFixed(3) +
								"%)";
						else if (stock.previousClose)
							output +=
								"(Previous close: " +
								stock.previousClose +
								")";

						if (stock.name)
							output += "\n> **Name:** " + stock.name;
						if (stock.currency)
							output += "\n> **Currency:** " + stock.currency;
						if (stock.volume)
							output +=
								"\n> **Volume:** " +
								stock.volume.toLocaleString("en-US");
						if (stock.currency && stock.marketCap)
							output +=
								"\n> **Market cap:** " +
								formatLongNumber(stock.marketCap);
						if (stock.bid && stock.ask && stock.previousClose)
							output +=
								"\n> **Previous close:** " +
								stock.previousClose;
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
								new Date(stock.updated) +
								"*</small>";

						editor.replaceSelection(`${output}` + "\n\n");

						for (const r in stock) delete stock[r];
					} else {
						// API call returned null
						logError("Couldn't retrieve stock information");
					}
				};

				new InsertLinkModal(this.app, selectedText, onSubmit).open();
			},
		});
	}
}
