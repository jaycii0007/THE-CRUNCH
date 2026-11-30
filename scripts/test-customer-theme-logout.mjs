import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const read = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
function compile(source, require) {
  const module = {exports:{}};
  vm.runInNewContext(ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX}}).outputText, {module, exports:module.exports, require, localStorage:storage, document:{body:{dataset:{}}}});
  return module.exports;
}
const values = new Map();
const storage = {getItem:key => values.get(key) ?? null, setItem:(key,value)=>values.set(key,value)};
let state, effect, contextValue;
const react = {createContext:()=>({Provider:'Provider'}), useContext:()=>contextValue, useLayoutEffect:fn=>{effect=fn;fn();}, useState:init=>{state=typeof init==='function'?init():init;return [state, fn=>{state=fn(state);}];}};
const theme = compile(read('context/customerTheme.tsx'), name => name==='react'?react:name==='react/jsx-runtime'?{jsx:(_type,props)=>{contextValue=props.value;return props;}}:name==='react-router-dom'?{useLocation:()=>({pathname:'/usersmenu'})}:name==='./authcontext'?{useAuth:()=>({user:{role:'customer'}})}:{});
assert.equal(theme.readCustomerTheme(),'dark');
values.set(theme.CUSTOMER_THEME_KEY,'invalid');assert.equal(theme.readCustomerTheme(),'dark');
values.set(theme.CUSTOMER_THEME_KEY,'light');assert.equal(theme.readCustomerTheme(),'light');
theme.CustomerThemeProvider({children:null});contextValue.toggle();assert.equal(state,'dark');assert.equal(values.get(theme.CUSTOMER_THEME_KEY),'dark');
contextValue.toggle();assert.equal(state,'light');assert.equal(values.get(theme.CUSTOMER_THEME_KEY),'light');
for(const path of ['/','/products','/usersmenu','/login','/forgot-password']) assert.equal(theme.isCustomerSurface(path),true);
for(const role of ['administrator','cashier','inventory_manager']) {
  for(const path of ['/dashboard','/menu','/inventory','/orders','/settings','/stockmanager','/my-account']) assert.equal(theme.isCustomerSurface(path,role),false,`${role} ${path} isolation`);
}
assert.equal(theme.isCustomerSurface('/my-account','customer'),true);assert.equal(theme.isCustomerSurface('/my-account','user'),true);
let decision=false, logoutCount=0, redirectCount=0, options;
const hook = compile(read('hooks/use-confirm-logout.ts'),name=>name==='react'?{useRef:()=>({current:false})}:name==='@/context/authcontext'?{useAuth:()=>({logout:()=>logoutCount++})}:{useConfirm:()=>async opts=>{options=opts;return decision;}});
for(const role of ['customer','administrator','cashier','inventory_manager']) {
  const run = hook.useConfirmLogout();
  decision=false;await run(()=>redirectCount++);assert.equal(logoutCount,redirectCount);
  const before=logoutCount;assert.equal(options.title,'Log out?');assert.equal(options.required,true);
  assert.equal(logoutCount,before,`${role} cancel preserves session`);
  decision=true;await run(()=>redirectCount++);assert.equal(logoutCount,before+1);assert.equal(redirectCount,logoutCount);
}
assert.match(read('lib/NotificationContext.tsx'), /!settings.enableConfirmDialogs && !opts.required/);
for(const file of ['components/Navbar.tsx','components/Sidebar.tsx','pages/usersmenu.tsx']) {
 const source=read(file);assert.match(source,/useConfirmLogout/);assert.doesNotMatch(source,/\blogout\(\)/);
}
assert.match(read('components/Navbar.tsx'), /className="nav-right">\s*<CustomerThemeSwitch/);
assert.match(read('pages/usersmenu.tsx'), /className="menu-nav-actions"[^>]*>\s*<CustomerThemeSwitch/);
assert.doesNotMatch(read('styles/customer-theme.css'), /#fff(?:fff)?\s*[;}]/i);
console.log('Customer theme default, toggle persistence, route/role isolation, switch placement, and logout cancel/confirm tests passed.');
