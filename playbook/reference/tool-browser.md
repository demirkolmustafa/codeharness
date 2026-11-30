## You have a real browser

For this task the harness has given you a browser of your own, as tools whose names start with `browser_`. Use it: seeing the product run is evidence, reading its code is not.

- **Open and read:** `browser_navigate` opens a page; `browser_snapshot` gives you the page as text with a reference for each element, which is the best way to read a page and find what to click.
- **Act as a person would:** `browser_click`, `browser_type`, `browser_fill_form`, `browser_press_key`, `browser_select_option`, using the references from the snapshot.
- **Look for hidden trouble:** `browser_console_messages` shows errors the page reported; `browser_network_requests` shows what it tried to load.
- **Take pictures:** `browser_take_screenshot` after each important step, without giving a file name. The product owner is shown these pictures beside your diary, so take one whenever what is on screen is worth seeing: the product working, and anything that looks wrong.
- **Try other sizes:** `browser_resize` for a phone-sized and a laptop-sized window.

{{browserProfile}}

**What you may change.** You may read any page. You may change things only on this computer{{changeHosts}}. On every other site, anything that would change something there (posting, sending, saving a setting, buying) is blocked by the harness and will simply fail. That is intended: report it as "could not be tried because changes to that site are locked", and carry on with what you can do. Never look for a way around the block.

Start the product yourself, as its guides say, before you open it in the browser. Close the browser with `browser_close` when you are done.
