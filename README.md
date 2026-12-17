# BrickLink Order Optimiser

A browser userscript that helps you find a low-cost way to complete a BrickLink wanted list across multiple sellers.

BrickLink's built-in Auto-select feature can be difficult to compare across different stores. This optimiser lets you collect seller quotes, compare combinations side by side, and decide whether buying from an extra seller is worth the savings.

<img width="1350" height="2572" alt="BricklinkOptimizer" src="https://github.com/user-attachments/assets/fe9305a2-8b42-4be2-a20b-66c37425ce17" />


## Features

- Compare prices and available quantities across the sellers you select.
- Find the lowest estimated total and the combination with the fewest sellers.
- Balance savings against the inconvenience of placing additional orders.
- Include estimated postage, seller minimum buys and bulk purchase quantities.
- Optionally restrict the comparison to new parts.
- See which parts each seller should supply and identify any missing pieces.
- Export separate BrickLink XML wanted lists for each seller.
- Retain captured quotes locally between page refreshes.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) in your browser.
2. Open [BrickLink-Optimiser.user.js](BrickLink-Optimiser.user.js) and select **Raw** on GitHub to install it with your userscript manager. Alternatively, copy the script into a new userscript in the manager and save it.
3. Open BrickLink, sign in normally and refresh the page.

The script is designed for both userscript managers and has been tested on Firefox with Tampermonkey. It activates on the BrickLink **Wanted List Buy** page.

## How to use it

1. Open a wanted list in BrickLink and click **Buy All**.
2. Set your preferred store location and any other store filters.
3. Click **Select** beside a seller to open BrickLink's store selection window. Once the seller has been captured, cancel or close the window without confirming the selection.
4. Repeat for the other sellers you want to compare. The **Optimiser** button at the bottom-right of the page displays the number of captured stores.
5. Open the optimiser, set your postage estimates and preferences, then click **Compare sellers**.
6. Review the proposed combinations and click **View stores** to see the individual seller orders.

You can capture more stores at any time and compare again. Selecting a previously captured store refreshes its quote.

Use **Clear quotes** before starting a different wanted list. If BrickLink returns a different selection of parts, the optimiser will ask whether to use that seller's matching stock while preserving your existing wanted quantities.

## Understanding the results

The optimiser prioritises completing your wanted list. When multiple combinations can supply the same number of required pieces, it highlights three options.

| Option | Description |
| --- | --- |
| **Lowest cost** | The lowest estimated overall cost found, including postage and minimum-order shortfalls. |
| **Recommended** | Balances the estimated cost with your preference for fewer separate orders. |
| **Fewest sellers** | The smallest number of sellers found that can achieve the highest available coverage. |

The **Saving needed for extra seller** setting controls the recommended option. For example, a value of 10 in your selected currency means an extra seller must save at least 10 after estimated postage to be worthwhile. This preference affects the ranking without adding a charge to the actual estimated total.

Other settings include:

- **Default postage per store** — the estimated delivery cost for each seller unless individually overridden.
- **Max stores** — the maximum number of sellers to consider in a combination, up to eight.
- **New parts only** — restrict the calculation to captured lots listed as new.

If no combination completes the wanted list, the optimiser prioritises the greatest number of matched pieces and displays the outstanding parts.

### Example

In an initial test using a 1,352-piece custom LEGO build, the optimiser found the following complete orders.

| Result | Sellers | Estimated total |
| --- | ---: | ---: |
| Lowest cost | 4 | A$199.38 |
| Recommended | 4 | A$199.38 |
| Fewest sellers | 3 | A$230.85 |

Using one additional seller saved an estimated **A$31.47**.

## Ordering the parts

Each proposed order can be expanded to show the seller, individual parts, quantities and costs.

- Click **Download store XML** to export that seller's assigned parts.
- Import the XML into a separate BrickLink wanted list and use it to purchase from the identified seller.
- If any parts are unavailable, download the missing-parts XML to search for them separately.

Review each cart before checkout to confirm quantities, conditions, prices, minimum-order requirements and actual postage.

## How it works

When you open a seller's selection window, BrickLink retrieves pricing and inventory information for that seller. The userscript observes the matching response already delivered to your browser and extracts the relevant part numbers, colours, quantities, prices, stock levels and buying restrictions.

The optimiser performs the calculation locally in JavaScript. It evaluates seller combinations, allocates the required pieces according to their available stock and prices, and accounts for bulk purchase quantities. It then estimates the total cost for each combination using your postage settings.

For smaller searches, it evaluates every seller subset within the selected limit. For larger searches, it focuses on promising combinations to keep the calculation practical.

It does not send additional requests to automatically scan BrickLink stores or create orders. You choose which sellers to capture and which orders to place.

## Privacy

The script uses your normal BrickLink session without reading or storing login credentials, authentication tokens or cookies. Captured store quotes and preferences are kept in your browser's local storage, and the optimiser does not transmit them to an external service.

The **Download safe diagnostics** button exports the optimised list's part and seller quote data together with basic capture statistics. It excludes session credentials, request headers and cookies. You can use this file when reporting issues without sharing a full browser network log.

## Limitations

- Results are based on the sellers and lots you have captured. A cheaper combination may exist among other sellers.
- Postage is estimated using the values you enter. Actual shipping costs, handling fees and taxes may differ.
- Minimum-order shortfalls are included as estimates of additional required spending. The script does not automatically select extra items to meet a minimum.
- Quantity-tiered pricing and changes in seller stock can affect the final checkout total.
- The optimiser uses the first captured quote to establish the wanted quantities. Check that the total matches your intended wanted list, particularly if the first seller has bulk purchase requirements.
- Larger seller searches use a heuristic and may not find the globally optimal combination.
- BrickLink website changes may affect the userscript's ability to capture seller quotes.

## Troubleshooting

If a seller is not captured, refresh the Buy page and click **Select** again. Make sure your userscript manager has enabled the script for BrickLink, and that you cancel the selection window after each quote.

If you encounter a problem, please report it in the repository's Issues section with a description, your browser and userscript manager, and the safe diagnostics file if relevant.

---

This is an independent community project and is not affiliated with, endorsed by, or supported by BrickLink or the LEGO Group.
