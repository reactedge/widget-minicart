import {expect, test, type Locator, type Page} from "@playwright/test";

const jacket = {
    item_id: 101, sku: "JACKET-BLUE", name: "Trail jacket", qty: 2, price: 42.75,
    thumbnail: {src: "https://shop.example.test/jacket.svg", alt: "Blue jacket"},
    options: [{label: "Size", value: "Medium"}, {label: "Colour", value: "Blue"}],
};
const hat = {
    item_id: 207, sku: "HAT", name: "Wool hat", qty: 1, price: 12.5,
    thumbnail: {src: "https://shop.example.test/hat.svg", alt: "Grey hat"},
};
const settings = {primaryColor: "#234567", secondaryColour: "#b45229"};
const sterling = {currency: "GBP", locale: "en-GB"};

let items: (typeof jacket | typeof hat)[];
let runtime: typeof sterling;
let widget: Locator;
let trigger: Locator;
let heading: Locator;
let checkout: Locator;
let subtotal: Locator;

test.beforeEach(async ({page}) => {
    items = [jacket, hat];
    runtime = sterling;
    await page.route("**/cdn/*.json*", route => route.fulfill({json: {
        runtime, settings, translations: {},
        data: {summary_count: items.reduce((sum, item) => sum + item.qty, 0), items},
    }}));
    await page.route("https://shop.example.test/*.svg", route => route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="navy"/></svg>',
    }));
    await page.route("**/checkout", route => route.fulfill({contentType: "text/html", body: "<h1>Test checkout</h1>"}));
    await page.goto("/?reactedge_debug=eager");
    widget = page.locator("minicart-widget").first();
    trigger = widget.getByRole("button", {name: "Cart", exact: true});
    await expect(trigger).toBeVisible();
    heading = widget.getByRole("heading", {name: "Your Cart"});
    checkout = widget.getByRole("link", {name: "Proceed to Checkout"});
    subtotal = widget.getByText("Subtotal", {exact: true}).locator("..").locator("span");
});

async function openCart() {
    await trigger.click();
    await expect(heading).toBeInViewport();
}

function row(product: typeof jacket | typeof hat) {
    return widget.getByRole("img", {name: product.thumbnail.alt}).locator("..");
}

async function changeCart(page: Page, updated: typeof items) {
    items = updated;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cart:changed")));
}

test("Display the number of items in the shopping cart when the cart is not empty.", async () => {
    await expect(widget.getByText("3", {exact: true})).toBeVisible();
    await openCart();
    await expect(widget.getByText("3 items in cart")).toBeVisible();
});

test("Allow shoppers to open and close the shopping cart from the current page.", async ({page}) => {
    const url = page.url();
    await expect(heading).not.toBeInViewport();
    await openCart();
    await expect(page).toHaveURL(url);
    await widget.getByRole("button", {name: "✕"}).click();
    await expect(heading).not.toBeInViewport();
    await expect(trigger).toBeVisible();
    await expect(page).toHaveURL(url);
});

test("Display the products supplied by the host website's shopping cart.", async () => {
    await openCart();
    await expect(widget.locator("img")).toHaveCount(items.length);
    for (const product of items) {
        await expect(widget.getByText(product.name, {exact: true})).toBeInViewport();
    }
});

test("Display each product's name, thumbnail, quantity and unit price.", async () => {
    await openCart();
    for (const product of items) {
        const line = row(product);
        const thumbnail = line.getByRole("img", {name: product.thumbnail.alt});
        await expect(thumbnail).toHaveAttribute("src", product.thumbnail.src);
        await expect(thumbnail).toBeVisible();
        await expect.poll(() => thumbnail.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
        await expect(line.getByText(product.name)).toBeVisible();
        await expect(line.getByText("Qty: " + product.qty)).toBeVisible();
        await expect(line.getByText("£" + product.price.toFixed(2))).toBeVisible();
    }
});

test("Display the selected product options when provided by the host website.", async () => {
    await openCart();
    for (const {label, value} of jacket.options) {
        await expect(row(jacket).getByText(label + ": " + value)).toBeVisible();
        await expect(row(hat).getByText(label + ": " + value)).toHaveCount(0);
    }
});

test("Calculate and display the subtotal using the quantities and unit prices supplied by the host website.", async ({page}) => {
    await openCart();
    await expect(subtotal).toHaveText("£98.00");
    await changeCart(page, [{...jacket, qty: 3}, hat]);
    await expect(subtotal).toHaveText("£140.75");
});

test("Format product prices and the subtotal using the configured currency and locale.", async ({page}) => {
    await openCart();
    await expect(row(jacket).getByText("£42.75")).toBeVisible();
    await expect(subtotal).toHaveText("£98.00");
    runtime = {currency: "EUR", locale: "fr-FR"};
    await page.reload();
    await openCart();
    await expect(row(jacket).getByText("42,75 €")).toBeVisible();
    await expect(row(hat).getByText("12,50 €")).toBeVisible();
    await expect(subtotal).toHaveText("98,00 €");
});

test("Allow shoppers to request the removal of an individual product from their shopping cart.", async ({page}) => {
    await page.evaluate(() => {
        document.addEventListener("widget:removeItem", event => {
            const {itemId} = (event as CustomEvent<{itemId: number}>).detail;
            document.body.dataset.removed = String(itemId);
        });
    });
    await openCart();
    await row(hat).getByRole("button").click();
    await expect(page.locator("body")).toHaveAttribute("data-removed", String(hat.item_id));
    await expect(row(jacket)).toBeVisible();
});

test("Refresh the shopping cart contents when the host website signals a cart change.", async ({page}) => {
    await openCart();
    await expect(row(jacket)).toBeVisible();
    await changeCart(page, [hat]);
    await expect(row(jacket)).toHaveCount(0);
    await expect(row(hat)).toBeVisible();
    await expect(widget.getByText("1 item in cart")).toBeVisible();
    await expect(subtotal).toHaveText("£12.50");
});

test("Inform shoppers when their shopping cart is empty.", async ({page}) => {
    await changeCart(page, []);
    await expect(widget.getByText("3", {exact: true})).toHaveCount(0);
    await openCart();
    await expect(widget.getByText("Your cart is empty.")).toBeInViewport();
    await expect(checkout).toHaveCount(0);
    await expect(subtotal).toHaveCount(0);
});

test("Allow shoppers to proceed to checkout when their shopping cart contains products.", async ({page}) => {
    await openCart();
    await expect(checkout).toHaveAttribute("href", "/checkout");
    await checkout.click();
    await expect(page).toHaveURL("/checkout");
    await expect(page.getByRole("heading", {name: "Test checkout"})).toBeVisible();
});

test("Apply the configured primary and secondary colours to the cart controls.", async () => {
    await expect(trigger).toHaveCSS("background-color", "rgb(35, 69, 103)");
    await expect(widget.getByText("3", {exact: true})).toHaveCSS("background-color", "rgb(180, 82, 41)");
    await openCart();
    await expect(checkout).toHaveCSS("background-color", "rgb(35, 69, 103)");
});
