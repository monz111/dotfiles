#!/bin/sh
mkdir -p ~/.config/nvim
#curl -LO --output-dir ~/.config/alacritty/theme https://github.com/catppuccin/alacritty/raw/main/catppuccin-mocha.toml
#ln -nfs ~/dotfiles/alacritty/alacritty.toml ~/.config/alacritty/alacritty.toml
ln -nfs ~/dotfiles/nvim ~/.config/nvim
ln -nfs ~/dotfiles/tmux/.tmux.conf ~/ 
ln -nfs ~/dotfiles/zsh/.zshrc ~/ 
#ln -nfs ~/dotfiles/starship/starship.toml ~/.config/starship.toml
ln -nfs ~/dotfiles/biome/.biome.json ~/
#ln -nfs ~/dotfiles/kitty/ ~/.config/kitty
ln -nfs ~/dotfiles/hammerspoon/init.lua ~/.hammerspoon
ln -nfs ~/dotfiles/sesh ~/.config/sesh
ln -nfs ~/dotfiles/ghostty ~/.config/ghostty
ln -nfs ~/dotfiles/lazygit ~/.config/lazygit
#ln -nfs ~/dotfiles/qutebrowser/config.py ~/.qutebrowser/config.py
#ln -nfs ~/dotfiles/qutebrowser/greasemonkey/ ~/.qutebrowser/greasemonkey
#ln -nfs ~/dotfiles/qutebrowser/userscripts/* ~/.qutebrowser/userscripts/
mkdir -p ~/.config/herdr-app/layouts ~/.config/herdr-app/mods
for f in keys.json settings.json themes layouts/my-main.json mods/file-icons mods/mods-hub mods/redline mods/spaces-avatars mods/file-view CLAUDE.md layouts/codee3.json mods/agents-cards mods/spaces-cards mods/pane-cards mods/sidebar-footer mods/look-settings; do ln -nfs ~/dotfiles/herdr-app/$f ~/.config/herdr-app/$f; done
# A symlinked mod folder's images don't show (herdr-app/CLAUDE.md): copy them to a real folder.
mkdir -p ~/.config/herdr-app/look-settings-icons && cp ~/dotfiles/herdr-app/mods/look-settings/*.svg ~/.config/herdr-app/look-settings-icons/
mkdir -p ~/.config/herdr-app/spaces-cards-icons && cp ~/dotfiles/herdr-app/mods/spaces-cards/*.svg ~/.config/herdr-app/spaces-cards-icons/
