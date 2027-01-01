// Used by subflows/to-chat-list.yaml right after `copyTextFrom` on the
// current screen's header title: records the title, whether it's the chat
// list ("Chats"), and a regex that matches exactly that title (so the flow
// can wait for it to go away).
var title = String(maestro.copiedText || '');
output.tclTitle = title;
output.tclAtChats = title === 'Chats';
output.tclTitleRe = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
