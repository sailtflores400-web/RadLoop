import {
  Breadcrumb,
  Button,
  Layout,
  Menu,
  Tooltip,
  Tag,
} from "@arco-design/web-react";
import {
  IconMenuFold,
  IconMenuUnfold,
  IconMoonFill,
  IconSunFill,
  IconSettings,
  IconSkin,
} from "@arco-design/web-react/icon";
import { useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useSession } from "@/app/session";
import { Brand } from "@/Brand";
import { useLocale } from "@/app/i18n";
import {
  getNavigationGroup,
  getNavigationItem,
  getVisibleNavigationGroups,
} from "@/app/route-manifest";
import { useAppSettings } from "@/app/settings";
import { THEME_COLORS } from "@/app/settings/constants";
import { SettingsDrawer } from "./SettingsDrawer";
const { Content, Footer, Header, Sider } = Layout;

const NAVBAR_HEIGHT = 60;
const COLLAPSED_WIDTH = 48;

export function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { session, logout, busy } = useSession();
  const user = session!;
  const home = "/staff/" + user.role;
  const t = useLocale();
  const { setTheme, settings, theme, updateSettings } = useAppSettings();
  const currentGroup = getNavigationGroup(location.pathname);
  const currentGroupKey = currentGroup?.key;
  const currentItem = getNavigationItem(location.pathname);
  const parentItem = currentItem?.parent
    ? getNavigationItem(currentItem.parent)
    : undefined;
  const visibleNavigationGroups = getVisibleNavigationGroups(user);
  const [collapsed, setCollapsed] = useState(false);
  const [navigationState, setNavigationState] = useState(() => ({
    routeGroupKey: currentGroupKey,
    openKeys: ["desk", "profile"],
  }));

  if (navigationState.routeGroupKey !== currentGroupKey) {
    setNavigationState((state) => ({
      routeGroupKey: currentGroupKey,
      openKeys:
        currentGroupKey && !state.openKeys.includes(currentGroupKey)
          ? [...state.openKeys, currentGroupKey]
          : state.openKeys,
    }));
  }

  const menuWidth = collapsed ? COLLAPSED_WIDTH : settings.menuWidth;
  const menuOpenKeys = collapsed ? [] : navigationState.openKeys;
  const contentStyle = {
    paddingLeft: settings.menu ? menuWidth : 0,
    paddingTop: settings.navbar ? NAVBAR_HEIGHT : 0,
  };

  return (
    <Layout className="app-shell">
      {settings.navbar ? (
        <div className="layout-navbar">
          <Header className="navbar">
            <div className="navbar-left">
              <Link className="navbar-logo" to={home}>
                <Brand />
              </Link>
            </div>
            <ul className="navbar-right">
              <li className="rl-warning">
                <Tag color="orange">虚构资料 · 模拟推理</Tag>
              </li>
              <li className="rl-extra">
                <Tooltip
                  content={
                    theme === "dark"
                      ? t("navbar.theme.light")
                      : t("navbar.theme.dark")
                  }
                >
                  <Button
                    shape="circle"
                    type="secondary"
                    className="navbar-icon-button"
                    aria-label={
                      theme === "dark"
                        ? t("navbar.theme.light")
                        : t("navbar.theme.dark")
                    }
                    icon={theme === "dark" ? <IconSunFill /> : <IconMoonFill />}
                    onClick={() =>
                      setTheme(theme === "dark" ? "light" : "dark")
                    }
                  />
                </Tooltip>
              </li>
              <li>
                <Tooltip content={t("settings.themeColor")}>
                  <Button
                    shape="circle"
                    type="secondary"
                    className="navbar-icon-button"
                    aria-label={t("settings.themeColor")}
                    icon={<IconSkin />}
                    onClick={() => {
                      const currentIndex = THEME_COLORS.findIndex(
                        (color) =>
                          color.toLowerCase() ===
                          settings.themeColor.toLowerCase(),
                      );
                      updateSettings({
                        themeColor:
                          THEME_COLORS[
                            (currentIndex + 1) % THEME_COLORS.length
                          ],
                      });
                    }}
                  />
                </Tooltip>
              </li>
              <li>
                <SettingsDrawer />
              </li>
              <li>
                <Link className="rl-profile" to={home + "/account"}>
                  {user.label}
                </Link>
              </li>
              <li>
                <Button size="small" disabled={busy} onClick={logout}>
                  退出登录
                </Button>
              </li>
            </ul>
          </Header>
        </div>
      ) : (
        <div className="fixed-settings">
          <SettingsDrawer
            trigger={
              <Button
                type="primary"
                size="large"
                aria-label={t("settings.title")}
                icon={<IconSettings />}
              />
            }
          />
        </div>
      )}

      {settings.menu && (
        <Sider
          className="layout-sider"
          width={settings.menuWidth}
          collapsedWidth={COLLAPSED_WIDTH}
          collapsed={collapsed}
          theme="light"
          breakpoint="lg"
          collapsible
          trigger={null}
          onCollapse={setCollapsed}
          style={{ paddingTop: settings.navbar ? NAVBAR_HEIGHT : 0 }}
        >
          <div className="menu-wrapper">
            <Menu
              className="app-menu"
              collapse={collapsed}
              selectedKeys={[currentItem?.parent ?? location.pathname]}
              openKeys={menuOpenKeys}
              onClickMenuItem={(key) => navigate(key)}
              onClickSubMenu={(_, keys) =>
                setNavigationState((state) => ({ ...state, openKeys: keys }))
              }
            >
              {visibleNavigationGroups.map((group) => (
                <Menu.SubMenu
                  key={group.key}
                  title={
                    <span className="app-menu-label">
                      <span className="app-menu-icon-slot">{group.icon}</span>
                      <span>{t(group.messageKey)}</span>
                    </span>
                  }
                >
                  {group.children.map((item) => (
                    <Menu.Item key={item.key}>
                      <span className="app-menu-item-label">
                        <span
                          className="app-menu-icon-slot"
                          aria-hidden="true"
                        />
                        <span>{t(item.messageKey)}</span>
                      </span>
                    </Menu.Item>
                  ))}
                </Menu.SubMenu>
              ))}
            </Menu>
          </div>
          <button
            className="collapse-btn"
            type="button"
            aria-label={
              collapsed ? t("layout.sider.expand") : t("layout.sider.collapse")
            }
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? <IconMenuUnfold /> : <IconMenuFold />}
          </button>
        </Sider>
      )}

      <Layout className="layout-content" style={contentStyle}>
        <Content className="app-content">
          <div className="layout-content-wrapper">
            {currentGroup && currentItem?.breadcrumb !== false && (
              <Breadcrumb className="layout-breadcrumb">
                <Breadcrumb.Item>{currentGroup.icon}</Breadcrumb.Item>
                <Breadcrumb.Item>{t(currentGroup.messageKey)}</Breadcrumb.Item>
                {parentItem &&
                  currentItem &&
                  parentItem.messageKey !== currentItem.messageKey && (
                    <Breadcrumb.Item>
                      {t(parentItem.messageKey)}
                    </Breadcrumb.Item>
                  )}
                <Breadcrumb.Item>
                  {currentItem && t(currentItem.messageKey)}
                </Breadcrumb.Item>
              </Breadcrumb>
            )}
            <div className="rl-mobile">
              <Tag color="orange">虚构资料 · 模拟推理</Tag>
              {visibleNavigationGroups.flatMap((g) =>
                g.children.map((i) => (
                  <Link key={i.key} to={i.key}>
                    {t(i.messageKey)}
                  </Link>
                )),
              )}
            </div>
            <Outlet />
          </div>
        </Content>
        {settings.footer && (
          <Footer className="app-footer">
            影迹 RadLoop · 虚构资料 · 模拟推理
          </Footer>
        )}
      </Layout>
    </Layout>
  );
}
