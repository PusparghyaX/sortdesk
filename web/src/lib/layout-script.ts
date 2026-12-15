// Kept apart from layout.tsx because the root layout (a server component) inlines this string.
export const CHAT_MIN = 300
export const CHAT_MAX = 640
export const KEYS = { nav: "sortdesk.nav", chat: "sortdesk.chat", chatWidth: "sortdesk.chat-width" }

// Runs before the page paints. A first visit on a screen under 1280 px starts with the rail and no chat,
// because both panels open would leave the desk less than 450 px.
export const layoutScript = `(function(){try{var d=document.documentElement,s=localStorage,w=innerWidth;
var n=s.getItem("${KEYS.nav}")||(w<1280?"rail":"open");
var c=s.getItem("${KEYS.chat}")||(w<1280?"closed":"open");
var x=parseInt(s.getItem("${KEYS.chatWidth}"),10);
d.dataset.nav=n;d.dataset.chat=c;
if(x>=${CHAT_MIN}&&x<=${CHAT_MAX})d.style.setProperty("--chat-size",x+"px")}catch(e){}})()`

