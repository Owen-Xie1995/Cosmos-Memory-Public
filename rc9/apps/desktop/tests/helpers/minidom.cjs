'use strict';
// Minimal DOM contract for renderer state races, not a browser/layout simulator.
// Real component render methods create the controls; disabled click semantics
// match native buttons so tests can assert that no API request was submitted.
class Element {
 constructor(tag,ownerDocument){this.tagName=tag.toUpperCase();this.ownerDocument=ownerDocument;this.parentElement=null;this.children=[];this.dataset={};this.attributes={};this.listeners=new Map();this.id='';this.className='';this.disabled=false;this.checked=false;this.open=false;this._text='';this._value=undefined;}
 append(...nodes){for(let n of nodes){if(typeof n!=='object'){const t=new Element('#text',this.ownerDocument);t._text=String(n);n=t;}if(n.parentElement)n.parentElement.removeChild(n);n.parentElement=this;this.children.push(n);}}
 removeChild(child){const i=this.children.indexOf(child);if(i<0)return child;this.children.splice(i,1);child.parentElement=null;return child;}
 remove(){this.parentElement?.removeChild(this);}
 replaceChildren(...nodes){for(const n of this.children)n.parentElement=null;this.children=[];this._text='';this.append(...nodes);}
 set textContent(value){this.replaceChildren();this._text=String(value);}
 get textContent(){return this._text+this.children.map(n=>n.textContent).join('');}
 set value(value){this._value=String(value);}
 get value(){if(this._value!==undefined)return this._value;if(this.tagName==='SELECT')return this.options[0]?.value||'';return '';}
 get options(){return this.children.filter(n=>n.tagName==='OPTION');}
 setAttribute(name,value){this.attributes[name]=String(value);if(name==='id')this.id=String(value);if(name==='class')this.className=String(value);}
 getAttribute(name){if(name==='id')return this.id;if(name==='class')return this.className;if(name.startsWith('data-'))return this.dataset[name.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]??null;return this.attributes[name]??(name in this?String(this[name]):null);}
 addEventListener(type,listener){const list=this.listeners.get(type)||[];list.push(listener);this.listeners.set(type,list);}
 async dispatchEvent(event){event.target??=this;event.currentTarget=this;for(const listener of this.listeners.get(event.type)||[])await listener(event);return true;}
 async click(){if(this.disabled)return false;return this.dispatchEvent({type:'click'});}
 contains(node){for(let n=node;n;n=n.parentElement)if(n===this)return true;return false;}
 matches(selector){return selector.split(',').some(s=>matches(this,s.trim()));}
 closest(selector){for(let n=this;n;n=n.parentElement)if(n.matches(selector))return n;return null;}
 querySelectorAll(selector){const found=[];const walk=node=>{for(const child of node.children){if(child.matches(selector))found.push(child);walk(child);}};walk(this);return found;}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
 focus(){this.ownerDocument.activeElement=this;}
 select(){}
 scrollIntoView(){}
}
function matches(node,selector){
 const parts=selector.split(/\s+/);if(parts.length>1){if(!matches(node,parts.pop()))return false;let ancestor=node.parentElement;while(parts.length){const target=parts.pop();while(ancestor&&!matches(ancestor,target))ancestor=ancestor.parentElement;if(!ancestor)return false;ancestor=ancestor.parentElement;}return true;}
 const attrs=[...selector.matchAll(/\[([\w-]+)(?:=["']?([^\]"']+)["']?)?\]/g)];selector=selector.replace(/\[[^\]]*\]/g,'');
 for(const [,name,value] of attrs){const got=node.getAttribute(name);if(got===null||value!==undefined&&got!==value)return false;}
 const id=selector.match(/#([\w-]+)/)?.[1];if(id&&node.id!==id)return false;
 for(const [,cls] of selector.matchAll(/\.([\w-]+)/g))if(!node.className.split(/\s+/).includes(cls))return false;
 const tag=selector.match(/^[a-z][\w-]*/i)?.[0];return !tag||node.tagName===tag.toUpperCase();
}
class Document {
 constructor(){this.body=new Element('body',this);this.activeElement=null;}
 createElement(tag){return new Element(tag,this);}
 querySelectorAll(selector){return this.body.querySelectorAll(selector);}
 querySelector(selector){return this.body.querySelector(selector);}
 getElementById(id){return this.querySelector('#'+id);}
}
module.exports={Document};
